package lifecycle

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/processing"
	"github.com/neksora/neksora/services/worker/internal/storage"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

type identityBroker struct{}

func (identityBroker) PublishDeadLetter(context.Context, processing.DeadLetter) error { return nil }
func (identityBroker) Redact(context.Context, string, string, string, map[string]bool) error {
	return nil
}
func (identityBroker) Aliases(context.Context, string, string, string, string) ([]string, error) {
	return nil, nil
}

func TestCustomerIdentityIntegration(t *testing.T) {
	if os.Getenv("WORKER_LIFECYCLE_TEST") != "1" {
		t.Skip("run through disposable test:integration stack")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(c.DatabaseURL, "/neksora_ci?") {
		t.Fatal("requires disposable PostgreSQL")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool, err := OpenPool(ctx, c.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	db, err := storage.Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	scope := Scope{uuid.NewString(), uuid.NewString(), "test"}
	if _, err = pool.Exec(ctx, `INSERT INTO neksora_ingestion.organizations(id,name) VALUES($1,'customer integration')`, scope.OrganizationID); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO neksora_ingestion.projects(id,organization_id,name,environment,allowed_origins,allow_identified,allow_user_email) VALUES($1,$2,'identity','test',ARRAY['https://shop.example'],true,true)`, scope.ProjectID, scope.OrganizationID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		pool.Exec(cleanup, "DELETE FROM neksora_lifecycle.jobs WHERE project_id=$1", scope.ProjectID)
		pool.Exec(cleanup, "DELETE FROM neksora_lifecycle.tombstones WHERE project_id=$1", scope.ProjectID)
		pool.Exec(cleanup, "DELETE FROM neksora_ingestion.projects WHERE id=$1", scope.ProjectID)
		pool.Exec(cleanup, "DELETE FROM neksora_ingestion.organizations WHERE id=$1", scope.OrganizationID)
	}()
	service := &Service{Pool: pool, Storage: db, Broker: identityBroker{}, ExportDir: t.TempDir()}
	template := testutil.Envelope()
	template.OrganizationID = scope.OrganizationID
	template.ProjectID = scope.ProjectID
	template.EmailAllowed = true
	visitorA, visitorB, session := uuid.NewString(), uuid.NewString(), uuid.NewString()
	baseTime := time.Now().UTC().Add(-time.Minute)
	write := func(visitor, user, email string, offset time.Duration) string {
		t.Helper()
		raw, _ := json.Marshal(template)
		var e contracts.Envelope
		json.Unmarshal(raw, &e)
		event := &e.Events[0]
		event.ID = uuid.NewString()
		event.Timestamp = baseTime.Add(offset)
		event.Mode = "identified"
		event.AnonymousID = visitor
		event.UserID = user
		event.Context["session"] = json.RawMessage(`{"id":"` + session + `","number":1,"started_at":"` + baseTime.Format(time.RFC3339Nano) + `","landing_page":"https://shop.example"}`)
		if user != "" {
			event.Type = "identify"
			event.Name = "$identify"
		}
		if email != "" {
			event.Properties["email"] = json.RawMessage(email)
		}
		if err := service.Write(ctx, e); err != nil {
			t.Fatal(err)
		}
		if err := service.Write(ctx, e); err != nil {
			t.Fatal("retry", err)
		}
		return event.ID
	}
	prelogin := write(visitorA, "", "", 0)
	write(visitorA, "account-A", `"Name@EXAMPLE.COM"`, time.Second)
	write(visitorB, "account-A", `"new@example.com"`, 2*time.Second)
	// Delivery order cannot let an older identify overwrite a newer email.
	write(visitorA, "account-A", `"old@example.com"`, time.Second)
	var email *string
	var customer string
	if err = pool.QueryRow(ctx, `SELECT customer_id::text,email FROM neksora_identity.customer_profiles WHERE project_id=$1 AND user_id='account-A'`, scope.ProjectID).Scan(&customer, &email); err != nil {
		t.Fatal(err)
	}
	if customer != contracts.CustomerID(scope.OrganizationID, scope.ProjectID, "test", "account-A") || email == nil || *email != "new@example.com" {
		t.Fatal("profile identity or ordering failed", customer, email)
	}
	var storedCustomer string
	if err = db.Conn.QueryRow(ctx, "SELECT toString(customer_id) FROM "+c.Database+".analytics_events WHERE project_id=? AND event_id=?", scope.ProjectID, prelogin).Scan(&storedCustomer); err != nil {
		t.Fatal(err)
	}
	if storedCustomer != customer {
		t.Fatal("pre-login ClickHouse customer UUID differs from PostgreSQL", storedCustomer, customer)
	}
	conflict := write(visitorA, "account-B", "", 3*time.Second)
	var visitor string
	var hasSession uint8
	if err = db.Conn.QueryRow(ctx, "SELECT anonymous_id,JSONHas(context,'session') FROM "+c.Database+".events WHERE project_id=? AND event_id=?", scope.ProjectID, conflict).Scan(&visitor, &hasSession); err != nil {
		t.Fatal(err)
	}
	if visitor != "" || hasSession != 0 {
		t.Fatal("conflict retained another account's visitor/session")
	}
	if err = pool.QueryRow(ctx, `SELECT user_id FROM neksora_identity.visitor_bindings WHERE project_id=$1 AND anonymous_id=$2`, scope.ProjectID, visitorA).Scan(&visitor); err != nil || visitor != "account-A" {
		t.Fatal("original visitor binding overwritten", err)
	}
	write(visitorB, "account-A", `null`, 4*time.Second)
	if err = pool.QueryRow(ctx, `SELECT email FROM neksora_identity.customer_profiles WHERE project_id=$1 AND user_id='account-A'`, scope.ProjectID).Scan(&email); err != nil || email != nil {
		t.Fatal("email removal failed", err)
	}
	if _, err = pool.Exec(ctx, `UPDATE neksora_ingestion.projects SET allow_user_email=false WHERE id=$1`, scope.ProjectID); err != nil {
		t.Fatal(err)
	}
	disabled := write(visitorB, "account-A", `"blocked@example.com"`, 5*time.Second)
	var hasEmail uint8
	if err = db.Conn.QueryRow(ctx, "SELECT JSONHas(properties,'email') FROM "+c.Database+".events WHERE project_id=? AND event_id=?", scope.ProjectID, disabled).Scan(&hasEmail); err != nil || hasEmail != 0 {
		t.Fatal("stale envelope permission bypassed current policy", err)
	}
	// New profiles must not retain an email from a queued event when either
	// current project policy or the original envelope forbids collection.
	for _, policy := range []struct {
		user           string
		projectAllows  bool
		envelopeAllows bool
	}{
		{"new-project-disabled", false, true},
		{"new-envelope-disabled", true, false},
	} {
		if _, err = pool.Exec(ctx, `UPDATE neksora_ingestion.projects SET allow_user_email=$2 WHERE id=$1`, scope.ProjectID, policy.projectAllows); err != nil {
			t.Fatal(err)
		}
		template.EmailAllowed = policy.envelopeAllows
		eventID := write(uuid.NewString(), policy.user, `"blocked@example.com"`, 6*time.Second)
		var emailCleared bool
		if err = pool.QueryRow(ctx, `SELECT email IS NULL AND email_timestamp IS NULL AND email_event_id IS NULL FROM neksora_identity.customer_profiles WHERE project_id=$1 AND user_id=$2`, scope.ProjectID, policy.user).Scan(&emailCleared); err != nil || !emailCleared {
			t.Fatal("disabled email persisted on new profile", policy.user, err)
		}
		if err = db.Conn.QueryRow(ctx, "SELECT JSONHas(properties,'email') FROM "+c.Database+".events WHERE project_id=? AND event_id=?", scope.ProjectID, eventID).Scan(&hasEmail); err != nil || hasEmail != 0 {
			t.Fatal("disabled email persisted in ClickHouse", policy.user, err)
		}
	}
	template.EmailAllowed = true
	if _, err = service.Enqueue(ctx, scope, "delete", "user", "account-A"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 4; i++ {
		if _, err = service.RunOne(ctx); err != nil {
			t.Fatal(err)
		}
	}
	write(visitorB, "account-A", `"replay@example.com"`, 6*time.Second)
	var count int
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM neksora_identity.customer_profiles WHERE project_id=$1 AND user_id='account-A'`, scope.ProjectID).Scan(&count); err != nil || count != 0 {
		t.Fatal("suppressed profile resurrected", err)
	}
	t.Log("verified stable customer UUID across devices/stores, pre-login linking, conflicts, retry ordering, removal, policy and deletion")
}

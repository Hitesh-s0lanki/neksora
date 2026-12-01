package storage

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

func TestClickHouseIntegration(t *testing.T) {
	if os.Getenv("WORKER_CLICKHOUSE_TEST") != "1" {
		t.Skip("set WORKER_CLICKHOUSE_TEST=1 to use an isolated database on configured ClickHouse")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	c.Database = "neksora_test_" + stringsWithoutHyphens(uuid.NewString())
	db, err := Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 30*time.Second)
		defer done()
		if db.Conn.Exec(cleanup, "DROP DATABASE IF EXISTS "+c.Database+" SYNC") != nil {
			t.Error("isolated ClickHouse test database cleanup failed")
		}
	}()
	for i := 0; i < 2; i++ {
		if err = db.Migrate(ctx, "../../../../databases/clickhouse/migrations"); err != nil {
			t.Fatal(err)
		}
	}
	// Repeated migration runs do not execute DDL again, and drift is refused.
	var checkpoints uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".schema_migrations").Scan(&checkpoints); err != nil || checkpoints == 0 {
		t.Fatal("migration checkpoints missing", err)
	}
	changed := t.TempDir()
	files, _ := filepath.Glob("../../../../databases/clickhouse/migrations/*.sql")
	for _, file := range files {
		raw, _ := os.ReadFile(file)
		if filepath.Base(file) == "001_events.sql" {
			raw = append(raw, []byte("\n-- unexpected edit\n")...)
		}
		if err = os.WriteFile(filepath.Join(changed, filepath.Base(file)), raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err = db.Migrate(ctx, changed); err == nil || !strings.Contains(err.Error(), "checksum changed") {
		t.Fatal("migration drift was not rejected", err)
	}
	if err = db.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	e := testutil.Envelope()
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	// Same ID in a later SDK batch and on a different event date must still count
	// once, without waiting for background ClickHouse merges.
	e.ReceivedAt = e.ReceivedAt.Add(time.Second)
	e.Events[0].Timestamp = e.Events[0].Timestamp.Add(-24 * time.Hour)
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	var count uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events WHERE project_id = ?", e.ProjectID).Scan(&count); err != nil {
		t.Fatal("deduplicated view query failed")
	}
	if count != 1 {
		t.Fatalf("retries inflated metrics: count=%d", count)
	}
	e.ProjectID = uuid.NewString()
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events").Scan(&count); err != nil {
		t.Fatal("scope query failed")
	}
	if count != 2 {
		t.Fatal("event IDs from separate projects incorrectly deduplicated")
	}
}
func stringsWithoutHyphens(s string) string {
	b := make([]byte, 0, len(s))
	for _, v := range []byte(s) {
		if v != '-' {
			b = append(b, v)
		}
	}
	return string(b)
}

func TestAnalyticsDimensionsIntegration(t *testing.T) {
	if os.Getenv("WORKER_CLICKHOUSE_TEST") != "1" {
		t.Skip("requires isolated ClickHouse database")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	c.Database = "neksora_dimensions_" + stringsWithoutHyphens(uuid.NewString())
	db, err := Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 10*time.Second)
		defer done()
		if db.Conn.Exec(cleanup, "DROP DATABASE IF EXISTS "+c.Database+" SYNC") != nil {
			t.Error("cleanup failed")
		}
	}()
	if err = db.Migrate(ctx, "../../../../databases/clickhouse/migrations"); err != nil {
		t.Fatal(err)
	}
	envelope := testutil.Envelope()
	originalProject := envelope.ProjectID
	sharedSession := "00000000-0000-4000-8000-000000000010"
	envelope.Events[0].Mode = "identified"
	envelope.Events[0].Context["timezone"] = json.RawMessage(`"Asia/Kolkata"`)
	envelope.Events[0].Context["timezone_offset_minutes"] = json.RawMessage(`330`)
	envelope.Events[0].Context["geo"] = json.RawMessage(`{"status":"resolved","source":"ip_database","country_code":"IN","city":"Mumbai"}`)
	envelope.Events[0].Context["device"] = json.RawMessage(`{"browser":"Chrome","os":"Android","type":"tablet","viewport_width":800,"viewport_height":600}`)
	envelope.Events[0].Context["session"] = json.RawMessage(`{"id":"` + sharedSession + `","number":1,"started_at":"` + envelope.Events[0].Timestamp.Format(time.RFC3339Nano) + `","landing_page":"https://shop.example/products"}`)
	for _, identity := range []struct{ visitor, user string }{{"browser-a", ""}, {"browser-b", ""}, {"browser-a", "customer-1"}, {"browser-b", "customer-1"}} {
		envelope.Events[0].ID = uuid.NewString()
		envelope.Events[0].AnonymousID = identity.visitor
		envelope.Events[0].UserID = identity.user
		if err = db.Write(ctx, envelope); err != nil {
			t.Fatal(err)
		}
		// Retry must not inflate event, visitor or session counts.
		if err = db.Write(ctx, envelope); err != nil {
			t.Fatal(err)
		}
	}
	var events, people, sessions uint64
	query := "SELECT count(), uniqExact(person_id), uniqExact(session_id) FROM " + c.Database + ".analytics_events WHERE project_id = ? AND environment = 'test'"
	if err = db.Conn.QueryRow(ctx, query, originalProject).Scan(&events, &people, &sessions); err != nil {
		t.Fatal(err)
	}
	if events != 4 || people != 1 || sessions != 1 {
		t.Fatalf("identity linking or dedup failed: events=%d people=%d sessions=%d", events, people, sessions)
	}
	var timezone, country, city, device string
	var offset int64
	if err = db.Conn.QueryRow(ctx, "SELECT timezone, timezone_offset_minutes, country_code, city, device_type FROM "+c.Database+".analytics_events LIMIT 1").Scan(&timezone, &offset, &country, &city, &device); err != nil {
		t.Fatal(err)
	}
	if timezone != "Asia/Kolkata" || offset != 330 || country != "IN" || city != "Mumbai" || device != "tablet" {
		t.Fatal("analytics dimensions lost")
	}
	// An account link from another environment/project cannot change this identity.
	envelope.Environment = "production"
	envelope.Events[0].ID = uuid.NewString()
	envelope.Events[0].AnonymousID = "browser-a"
	envelope.Events[0].UserID = "different-customer"
	if err = db.Write(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	envelope.Environment = "test"
	envelope.ProjectID = uuid.NewString()
	envelope.Events[0].ID = uuid.NewString()
	if err = db.Write(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	if err = db.Conn.QueryRow(ctx, query, originalProject).Scan(&events, &people, &sessions); err != nil {
		t.Fatal(err)
	}
	if events != 4 || people != 1 {
		t.Fatal("identity scopes leaked")
	}
	envelope.ProjectID = originalProject
	envelope.Events[0].ID = uuid.NewString()
	envelope.Events[0].Mode = "anonymous"
	envelope.Events[0].AnonymousID = ""
	envelope.Events[0].UserID = ""
	delete(envelope.Events[0].Context, "session")
	if err = db.Write(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	if err = db.Conn.QueryRow(ctx, query, originalProject).Scan(&events, &people, &sessions); err != nil {
		t.Fatal(err)
	}
	if events != 5 || people != 1 || sessions != 1 {
		t.Fatal("missing IDs must not create a shared unique user/session")
	}
}

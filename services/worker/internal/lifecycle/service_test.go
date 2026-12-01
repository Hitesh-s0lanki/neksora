package lifecycle

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/processing"
	"github.com/neksora/neksora/services/worker/internal/queue"
	"github.com/neksora/neksora/services/worker/internal/storage"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

func TestLifecycleIntegration(t *testing.T) {
	if os.Getenv("WORKER_LIFECYCLE_TEST") != "1" {
		t.Skip("run through the disposable test:integration stack")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(c.DatabaseURL, "/neksora_ci?") {
		t.Fatal("lifecycle integration requires the disposable neksora_ci PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	pool, err := OpenPool(ctx, c.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	envelope := testutil.Envelope()
	scope := Scope{uuid.NewString(), uuid.NewString(), "test"}
	envelope.OrganizationID = scope.OrganizationID
	envelope.ProjectID = scope.ProjectID
	if _, err = pool.Exec(ctx, "INSERT INTO neksora_ingestion.organizations(id,name) VALUES($1,'lifecycle integration')", scope.OrganizationID); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO neksora_ingestion.projects(id,organization_id,name,environment,allowed_origins) VALUES($1,$2,'lifecycle','test',ARRAY['https://shop.example'])", scope.ProjectID, scope.OrganizationID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 5*time.Second)
		defer done()
		pool.Exec(cleanup, "DELETE FROM neksora_lifecycle.jobs WHERE organization_id=$1", scope.OrganizationID)
		pool.Exec(cleanup, "DELETE FROM neksora_lifecycle.tombstones WHERE organization_id=$1", scope.OrganizationID)
		pool.Exec(cleanup, "DELETE FROM neksora_ingestion.projects WHERE organization_id=$1", scope.OrganizationID)
		pool.Exec(cleanup, "DELETE FROM neksora_ingestion.organizations WHERE id=$1", scope.OrganizationID)
	}()
	c.Database = "neksora_lifecycle_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	db, err := storage.Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 10*time.Second)
		defer done()
		if db.Conn.Exec(cleanup, "DROP DATABASE IF EXISTS "+c.Database+" SYNC") != nil {
			t.Error("ClickHouse cleanup failed")
		}
	}()
	if err = db.Migrate(ctx, "../../../../databases/clickhouse/migrations"); err != nil {
		t.Fatal(err)
	}
	ns, err := server.NewServer(&server.Options{Host: "127.0.0.1", Port: -1, JetStream: true, StoreDir: t.TempDir(), NoLog: true, NoSigs: true})
	if err != nil {
		t.Fatal(err)
	}
	go ns.Start()
	defer func() { ns.Shutdown(); ns.WaitForShutdown() }()
	if !ns.ReadyForConnections(5 * time.Second) {
		t.Fatal("NATS unavailable")
	}
	c.NATSURL = ns.ClientURL()
	c.Stream = "LIFECYCLE"
	c.Subject = "lifecycle.events"
	c.Consumer = "lifecycle_worker"
	c.DLQStream = "LIFECYCLE_DLQ"
	c.DLQSubject = "lifecycle.dlq"
	broker, err := queue.Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer broker.Conn.Close()
	if _, err = broker.JS.CreateStream(ctx, jetstream.StreamConfig{Name: c.Stream, Subjects: []string{c.Subject}, Storage: jetstream.FileStorage, Discard: jetstream.DiscardNew, MaxBytes: 16 * 1024 * 1024}); err != nil {
		t.Fatal(err)
	}
	if err = broker.Provision(ctx); err != nil {
		t.Fatal(err)
	}
	service := &Service{Pool: pool, Storage: db, Broker: broker, ExportDir: t.TempDir()}
	if err = service.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	visitorA, visitorB := uuid.NewString(), uuid.NewString()
	base := envelope.Events[0]
	base.Mode = "identified"
	base.AnonymousID = visitorA
	session := uuid.NewString()
	base.Context["session"] = json.RawMessage(`{"id":"` + session + `","number":1,"started_at":"` + base.Timestamp.Format(time.RFC3339Nano) + `","landing_page":"https://shop.example"}`)
	prelogin := base
	prelogin.ID = uuid.NewString()
	identified := base
	identified.ID = uuid.NewString()
	identified.UserID = "customer-delete"
	other := base
	other.ID = uuid.NewString()
	other.UserID = "customer-keep"
	other.AnonymousID = visitorB
	envelope.Events = []contracts.Event{prelogin, identified, other}
	count := func() uint64 {
		var count uint64
		if err := db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events WHERE project_id=?", scope.ProjectID).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	if err = service.Write(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	if count() != 3 {
		t.Fatal("initial write failed")
	}
	// Writes cannot bypass an in-flight lifecycle operation on the same project.
	barrier, err := service.begin(ctx, scope)
	if err != nil {
		t.Fatal(err)
	}
	waiting := make(chan error, 1)
	go func() { waiting <- service.Write(ctx, envelope) }()
	select {
	case err := <-waiting:
		barrier.Rollback(ctx)
		t.Fatal("write crossed lifecycle lock", err)
	case <-time.After(20 * time.Millisecond):
	}
	if err = barrier.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err = <-waiting; err != nil {
		t.Fatal(err)
	}
	// Unavailable policy must fail closed, before any analytics write.
	if _, err = pool.Exec(ctx, "ALTER TABLE neksora_lifecycle.tombstones RENAME TO tombstones_offline"); err != nil {
		t.Fatal(err)
	}
	policyError := service.Write(ctx, envelope)
	if _, err = pool.Exec(ctx, "ALTER TABLE neksora_lifecycle.tombstones_offline RENAME TO tombstones"); err != nil {
		t.Fatal(err)
	}
	if policyError == nil || count() != 3 {
		t.Fatal("policy outage allowed an analytics write")
	}
	var sessions uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".sessions").Scan(&sessions); err != nil || sessions != 1 {
		t.Fatal("derived session processing failed", err)
	}
	original, _ := json.Marshal(envelope)
	if _, err = broker.JS.Publish(ctx, c.Subject, original); err != nil {
		t.Fatal(err)
	}
	if err = service.PublishDeadLetter(ctx, processing.DeadLetter{Data: original, Stream: c.Stream, Sequence: 1, Attempts: 5, Reason: "storage_write_failed"}); err != nil {
		t.Fatal(err)
	}
	exportID, err := service.Enqueue(ctx, scope, "export", "project", "")
	if err != nil {
		t.Fatal(err)
	}
	run := func() {
		t.Helper()
		if ran, err := service.RunOne(ctx); err != nil || !ran {
			t.Fatal("job failed", err)
		}
	}
	run()
	artifact := filepath.Join(service.ExportDir, artifactName(exportID))
	raw, err := os.ReadFile(artifact)
	if err != nil || len(strings.Split(strings.TrimSpace(string(raw)), "\n")) != 3 {
		t.Fatal("export content incomplete", err)
	}
	if info, err := os.Stat(artifact); err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("unsafe export permissions")
	}
	deleteID, err := service.Enqueue(ctx, scope, "delete", "user", "customer-delete")
	if err != nil {
		t.Fatal(err)
	}
	// Primary marker commits even before alias discovery/physical cleanup.
	replay := envelope
	replay.Events = []contracts.Event{identified}
	replay.Events[0].ID = uuid.NewString()
	if err = service.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	if count() != 3 {
		t.Fatal("suppression marker did not immediately block the deleted user")
	}
	// Write learned the alias and enqueued an additional deletion job. Run all jobs.
	for i := 0; i < 10; i++ {
		ran, err := service.RunOne(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !ran {
			break
		}
	}
	if count() != 1 {
		t.Fatalf("user/pre-login deletion failed: rows=%d", count())
	}
	if _, err = os.Stat(artifact); !os.IsNotExist(err) {
		t.Fatal("old export survived deletion")
	}
	var state, storedSubject string
	if err = pool.QueryRow(ctx, "SELECT state,subject_value FROM neksora_lifecycle.jobs WHERE id=$1", deleteID).Scan(&state, &storedSubject); err != nil || state != "complete" || storedSubject != "" {
		t.Fatal("deletion did not complete/scrub the request", err)
	}
	// Pending mixed messages retain unrelated events, never the deleted subject.
	letters, err := broker.Inspect(ctx, 100)
	if err != nil || len(letters) != 1 {
		t.Fatal("dead-letter redaction failed", err)
	}
	dlq, _ := broker.JS.Stream(ctx, c.DLQStream)
	letter, err := dlq.GetMsg(ctx, letters[0].Sequence)
	if err != nil {
		t.Fatal(err)
	}
	var remaining contracts.Envelope
	if err = json.Unmarshal(letter.Data, &remaining); err != nil || len(remaining.Events) != 1 || remaining.Events[0].UserID != "customer-keep" {
		t.Fatal("mixed dead letter lost unrelated data", err)
	}
	// Simulate restoring an old letter from backup: guarded replay must not restore
	// the deleted person's events, including their pre-login browser history.
	if err = broker.PublishDeadLetter(ctx, processing.DeadLetter{Data: original, Stream: c.Stream, Sequence: 999, Attempts: 5, Reason: "storage_write_failed"}); err != nil {
		t.Fatal(err)
	}
	info, _ := dlq.Info(ctx)
	if err = broker.Replay(ctx, info.State.LastSeq, service.Guard); err != nil {
		t.Fatal(err)
	}
	consumer, err := broker.Consumer(ctx)
	if err != nil {
		t.Fatal(err)
	}
	processor := &processing.Processor{Writer: service, DLQ: service, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxAttempts: 5, MaxEvents: 100, RetryDelay: time.Second}
	for i := 0; i < 10; i++ {
		info, err := consumer.Info(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if info.NumPending == 0 && info.NumAckPending == 0 {
			break
		}
		msg, err := consumer.Next(jetstream.FetchMaxWait(time.Second))
		if err != nil {
			t.Fatal(err)
		}
		if err = processor.Handle(ctx, msg); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = broker.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	source, _ := broker.JS.Stream(ctx, c.Stream)
	sourceInfo, _ := source.Info(ctx)
	if sourceInfo.State.Msgs != 0 {
		t.Fatal("source storage not reclaimed")
	}
	if count() != 1 {
		t.Fatal("replay resurrected deleted data or inflated retained data")
	}
	// Same visitor without a user field remains suppressed after deletion.
	replay.Events = []contracts.Event{prelogin}
	replay.Events[0].ID = uuid.NewString()
	if err = service.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	if count() != 1 {
		t.Fatal("anonymous retry restored deleted history")
	}
	// Expired backlog is discarded, even if the broker/backup retained it longer.
	replay.Events = []contracts.Event{other}
	replay.Events[0].ID = uuid.NewString()
	replay.Events[0].Timestamp = time.Now().Add(-91 * 24 * time.Hour)
	if err = service.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	if count() != 1 {
		t.Fatal("expired replay restored data")
	}
	// The raw table TTL and immediately filtered view agree on event expiry.
	if err = db.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	if count() != 1 {
		t.Fatal("expired raw row became visible")
	}
	if err = db.Conn.Exec(ctx, "ALTER TABLE "+c.Database+".events_raw MATERIALIZE TTL SETTINGS mutations_sync=2"); err != nil {
		t.Fatal(err)
	}
	var rawCount uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events_raw FINAL").Scan(&rawCount); err != nil || rawCount != 1 {
		t.Fatal("physical TTL cleanup failed", err)
	}
	// A late account link discovers a previously unknown browser, then deletes its
	// already stored pre-login events without reopening the primary user identity.
	visitorC := uuid.NewString()
	late := other
	late.ID = uuid.NewString()
	late.AnonymousID = visitorC
	late.UserID = ""
	replay.Events = []contracts.Event{late}
	if err = service.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	if count() != 2 {
		t.Fatal("new browser fixture missing")
	}
	late.ID = uuid.NewString()
	late.UserID = "customer-delete"
	replay.Events = []contracts.Event{late}
	if err = service.Write(ctx, replay); err != nil {
		t.Fatal(err)
	}
	run()
	if count() != 1 {
		t.Fatal("late identity link restored deleted data")
	}
	// Exports after deletion contain only retained records and expire after 7 days.
	after, err := service.Enqueue(ctx, scope, "export", "project", "")
	if err != nil {
		t.Fatal(err)
	}
	run()
	raw, err = os.ReadFile(filepath.Join(service.ExportDir, artifactName(after)))
	if err != nil || strings.Contains(string(raw), "customer-delete") {
		t.Fatal("export leaked deleted identity", err)
	}
	if _, err = pool.Exec(ctx, "UPDATE neksora_lifecycle.jobs SET expires_at=now()-interval '1 second' WHERE id=$1", after); err != nil {
		t.Fatal(err)
	}
	if _, err = service.RunOne(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(service.ExportDir, artifactName(after))); !os.IsNotExist(err) {
		t.Fatal("expired export not removed")
	}
	// Invalid-but-scoped contract data keeps its original failure evidence,
	// while a deleted identity cannot bypass policy through a validation error.
	bad := other
	bad.Name = ""
	invalid := envelope
	invalid.Events = []contracts.Event{bad}
	badRaw, _ := json.Marshal(invalid)
	if err = service.PublishDeadLetter(ctx, processing.DeadLetter{Data: badRaw, Stream: c.Stream, Sequence: 777, Attempts: 1, Reason: "invalid_event_contract"}); err != nil {
		t.Fatal(err)
	}
	before, _ := dlq.Info(ctx)
	preserved, err := dlq.GetMsg(ctx, before.State.LastSeq)
	if err != nil || string(preserved.Data) != string(badRaw) {
		t.Fatal("original invalid contract evidence changed", err)
	}
	if err = broker.Replay(ctx, before.State.LastSeq, service.Guard); err == nil {
		t.Fatal("invalid contract was automatically replayed")
	}
	bad.UserID = "customer-delete"
	bad.AnonymousID = visitorA
	invalid.Events = []contracts.Event{bad}
	badRaw, _ = json.Marshal(invalid)
	if err = service.PublishDeadLetter(ctx, processing.DeadLetter{Data: badRaw, Stream: c.Stream, Sequence: 778, Attempts: 1, Reason: "invalid_event_contract"}); err != nil {
		t.Fatal(err)
	}
	afterInfo, _ := dlq.Info(ctx)
	if afterInfo.State.Msgs != before.State.Msgs {
		t.Fatal("invalid scoped batch bypassed deletion policy")
	}
	t.Log("verified retention, export expiry, durable user/visitor suppression, mixed-batch redaction, guarded replay, late identity links, session processing and source cleanup")
}

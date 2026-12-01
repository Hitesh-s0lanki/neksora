package queue

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/processing"
	"github.com/neksora/neksora/services/worker/internal/storage"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

func setupBroker(t *testing.T) (*NATS, jetstream.Consumer) {
	t.Helper()
	s, err := server.NewServer(&server.Options{Host: "127.0.0.1", Port: -1, JetStream: true, StoreDir: t.TempDir(), NoLog: true, NoSigs: true})
	if err != nil {
		t.Fatal(err)
	}
	go s.Start()
	t.Cleanup(func() { s.Shutdown(); s.WaitForShutdown() })
	if !s.ReadyForConnections(5 * time.Second) {
		t.Fatal("broker did not start")
	}
	c := config.Config{NATSURL: s.ClientURL(), Stream: "EVENTS", Subject: "events.v1", Consumer: "analytics", DLQStream: "DLQ", DLQSubject: "dlq.v1", Concurrency: 2, ProcessingTimeout: time.Second, AckWait: 15 * time.Second, MaxAttempts: 3, MaxEvents: 100, Replicas: 1, RetryDelay: 10 * time.Millisecond, DLQMaxBytes: 1048576}
	n, err := Open(c)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Conn.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err = n.JS.CreateStream(ctx, jetstream.StreamConfig{Name: c.Stream, Subjects: []string{c.Subject}, Storage: jetstream.FileStorage, Discard: jetstream.DiscardNew, MaxBytes: 1048576}); err != nil {
		t.Fatal(err)
	}
	if err = n.Provision(ctx); err != nil {
		t.Fatal(err)
	}
	if err = n.Provision(ctx); err != nil {
		t.Fatal("broker provisioning not repeatable:", err)
	}
	consumer, err := n.Consumer(ctx)
	if err != nil {
		t.Fatal(err)
	}
	return n, consumer
}

type retryWriter struct{ calls atomic.Int32 }

func (w *retryWriter) Write(context.Context, contracts.Envelope) error {
	if w.calls.Add(1) == 1 {
		return errors.New("temporary outage")
	}
	return nil
}
func waitUntil(t *testing.T, fn func() bool) {
	t.Helper()
	deadline := time.NewTimer(5 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		if fn() {
			return
		}
		select {
		case <-deadline.C:
			t.Fatal("condition did not become true")
		case <-ticker.C:
		}
	}
}
func TestWorkerRetryAndDeadLetters(t *testing.T) {
	n, consumer := setupBroker(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	writer := &retryWriter{}
	p := &processing.Processor{Writer: writer, DLQ: n, Log: log, MaxAttempts: 3, MaxEvents: 100, RetryDelay: 10 * time.Millisecond}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- n.Run(ctx, consumer, p, log) }()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("worker did not stop")
		}
	}()
	raw, _ := json.Marshal(testutil.Envelope())
	if _, err := n.JS.Publish(ctx, n.Config.Subject, raw); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, func() bool {
		info, err := consumer.Info(ctx)
		return err == nil && writer.calls.Load() == 2 && info.NumAckPending == 0 && info.NumPending == 0
	})
	if _, err := n.JS.Publish(ctx, n.Config.Subject, []byte(`{"broken"`)); err != nil {
		t.Fatal(err)
	}
	stream, err := n.JS.Stream(ctx, n.Config.DLQStream)
	if err != nil {
		t.Fatal(err)
	}
	waitUntil(t, func() bool {
		info, err := stream.Info(ctx)
		if err != nil || info.State.Msgs != 1 {
			return false
		}
		source, err := consumer.Info(ctx)
		return err == nil && source.NumAckPending == 0 && source.NumPending == 0
	})
	letter, err := stream.GetMsg(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if string(letter.Data) != `{"broken"` || letter.Header.Get("Neksora-Failure-Reason") != "invalid_envelope_json" || letter.Header.Get("Neksora-Source-Sequence") != "2" {
		t.Fatal("dead-letter metadata or payload not preserved")
	}
	if writer.calls.Load() != 2 {
		t.Fatal("malformed data reached database")
	}
}

func TestBrokerClickHouseIntegration(t *testing.T) {
	if os.Getenv("WORKER_CLICKHOUSE_TEST") != "1" {
		t.Skip("set WORKER_CLICKHOUSE_TEST=1 for broker-to-ClickHouse integration")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	c.Database = "neksora_pipeline_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	db, err := storage.Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 30*time.Second)
		defer done()
		if db.Conn.Exec(cleanup, "DROP DATABASE IF EXISTS "+c.Database+" SYNC") != nil {
			t.Error("pipeline test database cleanup failed")
		}
	}()
	if err = db.Migrate(ctx, "../../../../databases/clickhouse/migrations"); err != nil {
		t.Fatal(err)
	}
	n, consumer := setupBroker(t)
	p := &processing.Processor{Writer: db, DLQ: n, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxAttempts: 3, MaxEvents: 100, RetryDelay: time.Second}
	envelope := testutil.Envelope()
	for i := 0; i < 2; i++ {
		envelope.ReceivedAt = envelope.ReceivedAt.Add(time.Microsecond)
		raw, _ := json.Marshal(envelope)
		if _, err = n.JS.Publish(ctx, n.Config.Subject, raw); err != nil {
			t.Fatal(err)
		}
		msg, err := consumer.Next(jetstream.FetchMaxWait(time.Second))
		if err != nil {
			t.Fatal(err)
		}
		if err = p.Handle(ctx, msg); err != nil {
			t.Fatal(err)
		}
	}
	info, err := consumer.Info(ctx)
	if err != nil || info.NumAckPending != 0 || info.NumPending != 0 {
		t.Fatal("source messages not acknowledged after ClickHouse writes")
	}
	var count uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events").Scan(&count); err != nil {
		t.Fatal("pipeline event query failed")
	}
	if count != 1 {
		t.Fatalf("redelivery inflated pipeline count: %d", count)
	}
}

func TestCleanupProtectsUnacknowledgedGaps(t *testing.T) {
	n, consumer := setupBroker(t)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		if _, err := n.JS.Publish(ctx, n.Config.Subject, []byte(`{}`)); err != nil {
			t.Fatal(err)
		}
	}
	first, err := consumer.Next()
	if err != nil {
		t.Fatal(err)
	}
	second, err := consumer.Next()
	if err != nil {
		t.Fatal(err)
	}
	if err = second.DoubleAck(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = n.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	stream, _ := n.JS.Stream(ctx, n.Config.Stream)
	info, _ := stream.Info(ctx)
	if info.State.Msgs != 3 {
		t.Fatal("cleanup crossed an unacknowledged gap")
	}
	if err = first.DoubleAck(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = n.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	info, _ = stream.Info(ctx)
	if info.State.Msgs != 1 {
		t.Fatalf("processed prefix not reclaimed: %d", info.State.Msgs)
	}
	third, err := consumer.Next()
	if err != nil {
		t.Fatal(err)
	}
	if err = third.DoubleAck(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = n.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	info, _ = stream.Info(ctx)
	if info.State.Msgs != 0 {
		t.Fatal("completed queue did not drain")
	}
	// Never infer completion when another consumer might still need the data.
	if _, err = stream.CreateConsumer(ctx, jetstream.ConsumerConfig{Durable: "other", AckPolicy: jetstream.AckExplicitPolicy}); err != nil {
		t.Fatal(err)
	}
	if _, err = n.Cleanup(ctx); err == nil {
		t.Fatal("cleanup ignored an unexpected consumer")
	}
	dlq, _ := n.JS.Stream(ctx, n.Config.DLQStream)
	info, _ = dlq.Info(ctx)
	if info.Config.MaxAge != contracts.DeadLetterRetention {
		t.Fatal("dead letters have no bounded expiry")
	}
}

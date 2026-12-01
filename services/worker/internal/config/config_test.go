package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func setup(t *testing.T) string {
	t.Helper()
	for _, key := range []string{"CLICKHOUSE_TLS_CA_FILE", "CLICKHOUSE_ADDR", "CLICKHOUSE_DATABASE", "CLICKHOUSE_USER", "CLICKHOUSE_PASSWORD", "NATS_URL", "NATS_CREDENTIALS_FILE", "NATS_STREAM", "NATS_SUBJECT", "NATS_REPLICAS", "WORKER_CONSUMER", "WORKER_DLQ_STREAM", "WORKER_DLQ_SUBJECT", "WORKER_CONCURRENCY", "WORKER_MAX_ATTEMPTS", "INGESTION_MAX_EVENTS", "WORKER_PROCESSING_TIMEOUT", "WORKER_ACK_WAIT", "WORKER_RETRY_DELAY", "WORKER_DLQ_MAX_BYTES"} {
		t.Setenv(key, "")
	}
	t.Setenv("CLICKHOUSE_ADDR", "example.test:9440")
	t.Setenv("CLICKHOUSE_PASSWORD", "test-only")
	t.Setenv("DATABASE_URL", "postgresql://localhost/example?sslmode=disable")
	return filepath.Join(t.TempDir(), "missing.env")
}
func TestDefaultsAndEnvironmentPrecedence(t *testing.T) {
	path := setup(t)
	c, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if c.Concurrency != 4 || c.MaxAttempts != 5 || c.AckWait != 60*time.Second || c.Database != "neksora" {
		t.Fatal("incorrect defaults")
	}
	if err = os.WriteFile(path, []byte("CLICKHOUSE_PASSWORD=file-value\nWORKER_CONCURRENCY=8\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WORKER_CONCURRENCY", "2")
	c, err = Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if c.Password != "test-only" || c.Concurrency != 2 {
		t.Fatal("file overrode deployment environment")
	}
}
func TestInvalidSettings(t *testing.T) {
	for _, tc := range []struct{ key, value string }{
		{"CLICKHOUSE_ADDR", "invalid"}, {"CLICKHOUSE_PASSWORD", ""}, {"CLICKHOUSE_DATABASE", "db; DROP DATABASE default"},
		{"WORKER_CONCURRENCY", "0"}, {"WORKER_CONCURRENCY", "65"}, {"WORKER_MAX_ATTEMPTS", "invalid"},
		{"WORKER_PROCESSING_TIMEOUT", "-1s"}, {"WORKER_ACK_WAIT", "20s"}, {"WORKER_RETRY_DELAY", "invalid"},
		{"WORKER_DLQ_SUBJECT", "neksora.events.v1"}, {"WORKER_DLQ_SUBJECT", "events.*"}, {"WORKER_DLQ_STREAM", "NEKSORA_EVENTS"}, {"WORKER_DLQ_MAX_BYTES", "1"},
	} {
		t.Run(tc.key+"="+tc.value, func(t *testing.T) {
			path := setup(t)
			t.Setenv(tc.key, tc.value)
			if _, err := Load(path); err == nil {
				t.Fatal("invalid setting accepted")
			} else if strings.Contains(err.Error(), "test-only") {
				t.Fatal("credential leaked in error")
			}
		})
	}
}

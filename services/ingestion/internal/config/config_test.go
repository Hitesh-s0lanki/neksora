package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func environment(t *testing.T) string {
	t.Helper()
	for _, key := range []string{"INGESTION_GEOIP_DB", "INGESTION_TRUSTED_PROXY_CIDRS", "DATABASE_URL", "DATABASE_URL_UNPOOLED", "INGESTION_ADDR", "NATS_URL", "NATS_CREDENTIALS_FILE", "NATS_STREAM", "NATS_SUBJECT", "INGESTION_MAX_EVENTS", "INGESTION_MAX_INFLIGHT", "NATS_REPLICAS", "INGESTION_MAX_BODY_BYTES", "NATS_MAX_BYTES", "INGESTION_REQUEST_TIMEOUT"} {
		t.Setenv(key, "")
	}
	t.Setenv("DATABASE_URL", "postgresql://user:test-only@localhost/example?sslmode=require")
	return filepath.Join(t.TempDir(), "missing.env")
}
func TestDefaultsAndEnvironmentPrecedence(t *testing.T) {
	path := environment(t)
	c, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if c.MaxEvents != 100 || c.MaxBody != 524288 || c.MaxInflight != 64 || c.RequestTimeout != 10*time.Second {
		t.Fatal("incorrect ingestion defaults")
	}
	if c.MigrationURL != c.DatabaseURL {
		t.Fatal("missing migration URL fallback")
	}
	t.Setenv("DATABASE_URL_UNPOOLED", "postgresql://direct.test/example")
	if err = os.WriteFile(path, []byte("DATABASE_URL=postgresql://file.test/example\nINGESTION_MAX_EVENTS=8\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("INGESTION_MAX_EVENTS", "2")
	c, err = Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if c.MaxEvents != 2 || !strings.Contains(c.DatabaseURL, "localhost") || c.MigrationURL != "postgresql://direct.test/example" {
		t.Fatal("file overrode deployment environment")
	}
}
func TestRejectInvalidConfiguration(t *testing.T) {
	for _, tc := range []struct{ key, value string }{
		{"INGESTION_TRUSTED_PROXY_CIDRS", "0.0.0.0/0"}, {"INGESTION_TRUSTED_PROXY_CIDRS", "bad"}, {"DATABASE_URL", ""}, {"INGESTION_MAX_EVENTS", "0"}, {"INGESTION_MAX_EVENTS", "invalid"},
		{"INGESTION_MAX_INFLIGHT", "-1"}, {"NATS_REPLICAS", "0"},
		{"INGESTION_MAX_BODY_BYTES", "1023"}, {"INGESTION_MAX_BODY_BYTES", "524289"},
		{"NATS_MAX_BYTES", "1024"}, {"INGESTION_REQUEST_TIMEOUT", "invalid"}, {"INGESTION_REQUEST_TIMEOUT", "31s"},
	} {
		t.Run(tc.key+"="+tc.value, func(t *testing.T) {
			path := environment(t)
			t.Setenv(tc.key, tc.value)
			if _, err := Load(path); err == nil {
				t.Fatal("invalid configuration accepted")
			} else if strings.Contains(err.Error(), "test-only") {
				t.Fatal("credential leaked in configuration error")
			}
		})
	}
}
func TestPoolConfigurationAndCredentialRedaction(t *testing.T) {
	c, err := PoolConfig("postgresql://user:test-only@localhost/example?sslmode=require")
	if err != nil {
		t.Fatal(err)
	}
	if c.MaxConns != 10 || c.MinConns != 0 || c.ConnConfig.DefaultQueryExecMode != pgx.QueryExecModeExec || c.ConnConfig.ConnectTimeout != 5*time.Second {
		t.Fatal("unsafe pooler configuration")
	}
	if _, err := PoolConfig("postgresql://user:test-only@localhost/%ZZ"); err == nil || strings.Contains(err.Error(), "test-only") {
		t.Fatal("invalid DSN was accepted or exposed credentials")
	}
}

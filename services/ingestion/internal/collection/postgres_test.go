package collection

import (
	"context"
	"crypto/sha256"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/neksora/neksora/services/ingestion/internal/config"
)

// Opt-in: all DDL and fixtures are rolled back on the supplied database.
func TestPostgresIntegration(t *testing.T) {
	if os.Getenv("INGESTION_DATABASE_TEST") != "1" {
		t.Skip("set INGESTION_DATABASE_TEST=1 to test the configured database inside a rolled-back transaction")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	pc, err := config.PoolConfig(c.MigrationURL)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		t.Fatal("pool initialization failed")
	}
	defer pool.Close()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal("database connection failed")
	}
	defer tx.Rollback(context.Background())
	// Use a disposable schema, leaving production tables and migration state intact.
	var schema string
	if err = tx.QueryRow(ctx, `SELECT 'ingestion_test_' || replace(gen_random_uuid()::text,'-','')`).Scan(&schema); err != nil {
		t.Fatal("test schema generation failed")
	}
	sql, err := os.ReadFile("../../../../databases/postgres/migrations/001_ingestion.sql")
	if err != nil {
		t.Fatal(err)
	}
	sql = []byte(strings.ReplaceAll(string(sql), "neksora_ingestion", schema))
	if _, err = tx.Exec(ctx, string(sql), pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatal("test migration failed")
	}
	diagnostics, err := os.ReadFile("../../../../databases/postgres/migrations/005_collection_diagnostics.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, strings.ReplaceAll(string(diagnostics), "neksora_ingestion", schema), pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatal("diagnostics migration failed")
	}
	serverSQL, err := os.ReadFile("../../../../databases/postgres/migrations/006_server_collection_keys.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, strings.ReplaceAll(string(serverSQL), "neksora_ingestion", schema), pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatal("server credential migration failed", err)
	}
	identitySQL, err := os.ReadFile("../../../../databases/postgres/migrations/007_customer_identity.sql")
	if err != nil {
		t.Fatal(err)
	}
	identityMigration := strings.ReplaceAll(strings.ReplaceAll(string(identitySQL), "neksora_ingestion", schema), "neksora_identity", schema+"_identity")
	if _, err = tx.Exec(ctx, identityMigration, pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatal(err)
	}
	// Rewrites only our schema identifier, not user values.
	store := Postgres{Pool: scopedDB{tx: tx, schema: schema}}
	org := "00000000-0000-4000-8000-000000000001"
	project := "00000000-0000-4000-8000-000000000002"
	if _, err = tx.Exec(ctx, "INSERT INTO "+schema+".organizations(id,name) VALUES($1,'integration')", org); err != nil {
		t.Fatal("organization fixture failed")
	}
	if _, err = tx.Exec(ctx, "INSERT INTO "+schema+".projects(id,organization_id,name,environment,allowed_origins,events_per_minute) VALUES($1,$2,'integration','test',ARRAY['https://shop.example'],2)", project, org); err != nil {
		t.Fatal("project fixture failed")
	}
	hash := sha256.Sum256([]byte("pk_integration"))
	if _, err = tx.Exec(ctx, "INSERT INTO "+schema+".collection_keys(key_hash,project_id) VALUES($1,$2)", hash[:], project); err != nil {
		t.Fatal("key fixture failed")
	}
	p, err := store.Resolve(ctx, "pk_integration")
	if err != nil || p.ID != project || p.OrganizationID != org {
		t.Fatal("tenant resolution failed")
	}
	serverKey := "sk_" + strings.Repeat("a", 64)
	serverHash := sha256.Sum256([]byte(serverKey))
	if _, err = tx.Exec(ctx, "INSERT INTO "+schema+".server_keys(project_id,name,key_hash,prefix,expires_at) VALUES($1,'test',$2,'sk_test',now()+interval '1 hour')", project, serverHash[:]); err != nil {
		t.Fatal(err)
	}
	if resolved, err := store.ResolveServer(ctx, serverKey); err != nil || resolved.ID != project {
		t.Fatal("server scope resolution failed", err)
	}
	for _, change := range []string{"expires_at=now()-interval '1 second'", "scopes=ARRAY[]::text[]", "revoked_at=now()"} {
		if _, err = tx.Exec(ctx, "UPDATE "+schema+".server_keys SET expires_at=now()+interval '1 hour',scopes=ARRAY['events:write'],revoked_at=NULL"); err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(ctx, "UPDATE "+schema+".server_keys SET "+change); err != nil {
			t.Fatal(err)
		}
		if _, err = store.ResolveServer(ctx, serverKey); err != ErrKey {
			t.Fatal("invalid server credential accepted", err)
		}
	}
	ids := []string{"00000000-0000-4000-8000-000000000003"}
	if err = store.RecordOutcome(ctx, p, ids, true, ""); err != nil {
		t.Fatalf("diagnostics acceptance failed: %v", err)
	}
	if err = store.RecordOutcome(ctx, p, []string{}, false, "broker_unavailable"); err != nil {
		t.Fatal("diagnostics rejection failed")
	}
	var accepted, rejected int
	var recent []string
	var code string
	if err = tx.QueryRow(ctx, "SELECT accepted_events,rejected_batches,recent_event_ids::text[],last_error_code FROM "+schema+".collection_diagnostics WHERE project_id=$1", p.ID).Scan(&accepted, &rejected, &recent, &code); err != nil {
		t.Fatal("diagnostics read failed")
	}
	if accepted != 1 || rejected != 1 || len(recent) != 1 || recent[0] != ids[0] || code != "broker_unavailable" {
		t.Fatal("diagnostics counters or receipt changed")
	}
	if _, err = store.Resolve(ctx, "pk_invalid"); err != ErrKey {
		t.Fatal("unknown key accepted")
	}
	if ok, err := store.OriginAllowed(ctx, "https://shop.example"); err != nil || !ok {
		t.Fatal("registered origin rejected")
	}
	if ok, err := store.Reserve(ctx, p, 2); err != nil || !ok {
		t.Fatal("quota reservation failed")
	}
	if ok, err := store.Reserve(ctx, p, 1); err != nil || ok {
		t.Fatal("quota exceeded")
	}
	if _, err = tx.Exec(ctx, "UPDATE "+schema+".collection_keys SET revoked_at=now()"); err != nil {
		t.Fatal("revoke fixture failed")
	}
	if _, err = store.Resolve(ctx, "pk_integration"); err != ErrKey {
		t.Fatal("revoked key accepted")
	}
}

type scopedDB struct {
	tx     pgx.Tx
	schema string
}

func (s scopedDB) QueryRow(ctx context.Context, query string, args ...any) pgx.Row {
	return s.tx.QueryRow(ctx, strings.ReplaceAll(query, "neksora_ingestion", s.schema), args...)
}
func (s scopedDB) Exec(ctx context.Context, query string, args ...any) (pgconn.CommandTag, error) {
	return s.tx.Exec(ctx, strings.ReplaceAll(query, "neksora_ingestion", s.schema), args...)
}

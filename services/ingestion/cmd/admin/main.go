package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/neksora/neksora/services/ingestion/internal/broker"
	"github.com/neksora/neksora/services/ingestion/internal/collection"
	"github.com/neksora/neksora/services/ingestion/internal/config"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	action := flag.String("action", "check-db", "check-db, migrate, provision, revoke, broker-init")
	env := flag.String("env", "../../.env", "environment file")
	migrations := flag.String("migrations", "../../databases/postgres/migrations", "migration directory")
	org := flag.String("organization", "", "existing organization UUID; omitted creates an organization")
	name := flag.String("name", "", "project name")
	environment := flag.String("environment", "test", "test or production")
	origins := flag.String("origins", "", "comma-separated exact website origins")
	identified := flag.Bool("allow-identified", false, "permit unverified client identity fields")
	quota := flag.Int("events-per-minute", 6000, "project event rate limit")
	project := flag.String("project", "", "project UUID for revoking all its collection keys")
	flag.Parse()
	c, err := config.Load(*env)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if *action == "broker-init" {
		n, err := broker.Open(c)
		if err != nil {
			return err
		}
		defer n.Conn.Close()
		if n.Provision(ctx, c) != nil {
			return errors.New("stream creation failed; check broker permissions and existing stream settings")
		}
		fmt.Println("JetStream file-backed stream ready")
		return nil
	}
	raw := c.DatabaseURL
	if *action == "migrate" {
		raw = c.MigrationURL
	}
	pc, err := config.PoolConfig(raw)
	if err != nil {
		return err
	}
	pool, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		return errors.New("cannot initialize database pool")
	}
	defer pool.Close()
	if pool.Ping(ctx) != nil {
		return errors.New("database connection failed; verify credentials, TLS, and network access")
	}
	switch *action {
	case "check-db":
		fmt.Println("PostgreSQL connection successful")
		return nil
	case "migrate":
		if err = migrate(ctx, pool, *migrations); err != nil {
			return err
		}
		fmt.Println("PostgreSQL migrations applied")
		return nil
	case "provision":
		if strings.TrimSpace(*name) == "" || (*environment != "test" && *environment != "production") || *quota < 1 {
			return errors.New("provide --name, --environment test|production and a positive quota")
		}
		allowed := strings.Split(*origins, ",")
		for i, v := range allowed {
			allowed[i] = strings.TrimSpace(v)
			if !collection.ValidOrigin(allowed[i]) {
				return errors.New("origins must be exact HTTP(S) origins without paths or trailing slashes")
			}
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return errors.New("cannot begin project provisioning")
		}
		defer tx.Rollback(ctx)
		organizationID := *org
		if organizationID == "" {
			organizationID = uuid()
			if _, err = tx.Exec(ctx, `INSERT INTO neksora_ingestion.organizations(id,name) VALUES($1,$2)`, organizationID, *name); err != nil {
				return errors.New("organization provisioning failed")
			}
		}
		projectID := uuid()
		keyBytes := make([]byte, 32)
		if _, err = rand.Read(keyBytes); err != nil {
			return errors.New("key generation failed")
		}
		key := "pk_" + hex.EncodeToString(keyBytes)
		hash := sha256.Sum256([]byte(key))
		if _, err = tx.Exec(ctx, `INSERT INTO neksora_ingestion.projects(id,organization_id,name,environment,allowed_origins,allow_identified,events_per_minute) VALUES($1,$2,$3,$4,$5,$6,$7)`, projectID, organizationID, *name, *environment, allowed, *identified, *quota); err != nil {
			return errors.New("project provisioning failed; check organization and duplicate project names")
		}
		if _, err = tx.Exec(ctx, `INSERT INTO neksora_ingestion.collection_keys(key_hash,project_id) VALUES($1,$2)`, hash[:], projectID); err != nil {
			return errors.New("collection key provisioning failed")
		}
		if tx.Commit(ctx) != nil {
			return errors.New("project provisioning commit failed")
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]string{"organization_id": organizationID, "project_id": projectID, "project_key": key, "environment": *environment})
	case "revoke":
		tag, err := pool.Exec(ctx, `UPDATE neksora_ingestion.collection_keys SET revoked_at=now() WHERE project_id=$1 AND revoked_at IS NULL`, *project)
		if err != nil {
			return errors.New("key revocation failed; provide a valid --project UUID")
		}
		fmt.Printf("Revoked %d collection keys\n", tag.RowsAffected())
		return nil
	default:
		return errors.New("unknown admin action")
	}
}
func uuid() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic("random source unavailable")
	}
	b[6] = (b[6] & 15) | 64
	b[8] = (b[8] & 63) | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}
func migrate(ctx context.Context, pool *pgxpool.Pool, dir string) error {
	files, err := filepath.Glob(filepath.Join(dir, "*.sql"))
	if err != nil || len(files) == 0 {
		return errors.New("no SQL migrations found")
	}
	sort.Strings(files)
	tx, err := pool.Begin(ctx)
	if err != nil {
		return errors.New("cannot begin migrations")
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(746281193)`); err != nil {
		return errors.New("cannot lock migrations")
	}
	if _, err = tx.Exec(ctx, `CREATE SCHEMA IF NOT EXISTS neksora_ingestion; CREATE TABLE IF NOT EXISTS neksora_ingestion.schema_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`, pgx.QueryExecModeSimpleProtocol); err != nil {
		return errors.New("cannot initialize migration metadata")
	}
	for _, file := range files {
		sql, err := os.ReadFile(file)
		if err != nil {
			return errors.New("cannot read migration")
		}
		hash := sha256.Sum256(sql)
		checksum := hex.EncodeToString(hash[:])
		name := filepath.Base(file)
		var existing string
		err = tx.QueryRow(ctx, `SELECT checksum FROM neksora_ingestion.schema_migrations WHERE name=$1`, name).Scan(&existing)
		if err == nil {
			if existing != checksum {
				return fmt.Errorf("migration checksum changed: %s", name)
			}
			continue
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return errors.New("cannot read migration metadata")
		}
		if _, err = tx.Exec(ctx, string(sql), pgx.QueryExecModeSimpleProtocol); err != nil {
			return fmt.Errorf("migration failed: %s", name)
		}
		if _, err = tx.Exec(ctx, `INSERT INTO neksora_ingestion.schema_migrations(name,checksum) VALUES($1,$2)`, name, checksum); err != nil {
			return errors.New("cannot record migration")
		}
	}
	if tx.Commit(ctx) != nil {
		return errors.New("migration commit failed")
	}
	return nil
}

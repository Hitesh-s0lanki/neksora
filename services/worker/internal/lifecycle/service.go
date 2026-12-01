// Package lifecycle owns durable suppression markers and serialized data jobs.
package lifecycle

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/processing"
	"github.com/neksora/neksora/services/worker/internal/storage"
)

type Scope struct {
	OrganizationID string `json:"organization_id"`
	ProjectID      string `json:"project_id"`
	Environment    string `json:"environment"`
}

func (s Scope) Validate() error {
	if _, err := uuid.Parse(s.OrganizationID); err != nil {
		return errors.New("organization UUID required")
	}
	if _, err := uuid.Parse(s.ProjectID); err != nil {
		return errors.New("project UUID required")
	}
	if s.Environment != "test" && s.Environment != "production" {
		return errors.New("environment must be test or production")
	}
	return nil
}
func (s Scope) args() []any { return []any{s.OrganizationID, s.ProjectID, s.Environment} }
func (s Scope) lock() int64 {
	hash := sha256.Sum256([]byte(strings.ToLower(s.OrganizationID+":"+s.ProjectID) + ":" + s.Environment))
	return int64(binary.BigEndian.Uint64(hash[:8]))
}

type Broker interface {
	PublishDeadLetter(context.Context, processing.DeadLetter) error
	Redact(context.Context, string, string, string, map[string]bool) error
	Aliases(context.Context, string, string, string, string) ([]string, error)
}
type Service struct {
	Pool      *pgxpool.Pool
	Storage   *storage.ClickHouse
	Broker    Broker
	ExportDir string
}

func OpenPool(ctx context.Context, raw string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(raw)
	if err != nil {
		return nil, errors.New("invalid lifecycle PostgreSQL configuration")
	}
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	cfg.MaxConns = 10
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, errors.New("cannot initialize lifecycle PostgreSQL")
	}
	return pool, nil
}
func (s *Service) Ready(ctx context.Context) error {
	if _, err := s.Pool.Exec(ctx, "SELECT subject_hash FROM neksora_lifecycle.tombstones LIMIT 0"); err != nil {
		return errors.New("lifecycle schema unavailable; run PostgreSQL migrations")
	}
	if _, err := s.Pool.Exec(ctx, "SELECT id FROM neksora_lifecycle.jobs LIMIT 0"); err != nil {
		return errors.New("lifecycle jobs unavailable")
	}
	if _, err := s.Pool.Exec(ctx, "SELECT customer_id FROM neksora_identity.customer_profiles LIMIT 0"); err != nil {
		return errors.New("customer identity schema unavailable; run PostgreSQL migrations")
	}
	return os.MkdirAll(s.ExportDir, 0700)
}
func (s *Service) begin(ctx context.Context, scope Scope) (pgx.Tx, error) {
	if err := scope.Validate(); err != nil {
		return nil, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", scope.lock()); err != nil {
		tx.Rollback(context.Background())
		return nil, err
	}
	return tx, nil
}
func markers(ctx context.Context, tx pgx.Tx, scope Scope, keys []string) (map[string]bool, error) {
	query := "SELECT subject_hash FROM neksora_lifecycle.tombstones WHERE organization_id=$1 AND project_id=$2 AND environment=$3"
	args := scope.args()
	if keys != nil {
		query += " AND subject_hash=ANY($4::text[])"
		args = append(args, keys)
	}
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]bool{}
	for rows.Next() {
		var key string
		if err = rows.Scan(&key); err != nil {
			return nil, err
		}
		result[key] = true
	}
	return result, rows.Err()
}
func insertMarker(ctx context.Context, tx pgx.Tx, scope Scope, kind, value string) (bool, error) {
	args := append(scope.args(), contracts.SubjectHash(kind, value))
	tag, err := tx.Exec(ctx, "INSERT INTO neksora_lifecycle.tombstones(organization_id,project_id,environment,subject_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", args...)
	return tag.RowsAffected() > 0, err
}
func insertJob(ctx context.Context, tx pgx.Tx, scope Scope, kind, subjectKind, value string) (string, error) {
	id := uuid.NewString()
	args := append([]any{id}, scope.args()...)
	args = append(args, kind, subjectKind, value)
	_, err := tx.Exec(ctx, "INSERT INTO neksora_lifecycle.jobs(id,organization_id,project_id,environment,kind,subject_kind,subject_value) VALUES($1,$2,$3,$4,$5,$6,$7)", args...)
	return id, err
}
func (s *Service) filterTx(ctx context.Context, tx pgx.Tx, scope Scope, e contracts.Envelope) (contracts.Envelope, error) {
	keys := []string{}
	for _, event := range e.Events {
		keys = append(keys, contracts.SubjectKeys(event)...)
	}
	blocked, err := markers(ctx, tx, scope, keys)
	if err != nil {
		return e, err
	}
	// A late identity link may reveal a browser unknown when deletion was requested.
	// Persist its marker and queue cleanup of any pre-login rows before proceeding.
	for _, event := range e.Events {
		if event.UserID != "" && event.AnonymousID != "" && blocked[contracts.SubjectHash("user", event.UserID)] && !blocked[contracts.SubjectHash("visitor", event.AnonymousID)] {
			inserted, err := insertMarker(ctx, tx, scope, "visitor", event.AnonymousID)
			if err != nil {
				return e, err
			}
			if inserted {
				if _, err = insertJob(ctx, tx, scope, "delete", "visitor", ""); err != nil {
					return e, err
				}
			}
			blocked[contracts.SubjectHash("visitor", event.AnonymousID)] = true
		}
	}
	kept := make([]contracts.Event, 0, len(e.Events))
	cutoff := time.Now().Add(-contracts.EventRetention)
	for _, event := range e.Events {
		if !event.Timestamp.Before(cutoff) && !contracts.Suppressed(event, blocked) {
			kept = append(kept, event)
		}
	}
	e.Events = kept
	return e, nil
}
func (s *Service) Filter(ctx context.Context, e contracts.Envelope) (contracts.Envelope, error) {
	scope := Scope{e.OrganizationID, e.ProjectID, e.Environment}
	tx, err := s.begin(ctx, scope)
	if err != nil {
		return e, err
	}
	defer tx.Rollback(context.Background())
	e, err = s.filterTx(ctx, tx, scope, e)
	if err != nil {
		return e, err
	}
	return e, tx.Commit(ctx)
}

// Write holds the same project lock as deletion/export. No in-flight write can
// cross a deletion marker's commit; failures to read policy fail closed.
func (s *Service) Write(ctx context.Context, e contracts.Envelope) error {
	scope := Scope{e.OrganizationID, e.ProjectID, e.Environment}
	tx, err := s.begin(ctx, scope)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	e, err = s.filterTx(ctx, tx, scope, e)
	if err != nil {
		return err
	}
	if len(e.Events) > 0 {
		e, err = identityTx(ctx, tx, scope, e)
		if err != nil {
			return err
		}
		if err = s.Storage.Write(ctx, e); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}
func (s *Service) Enqueue(ctx context.Context, scope Scope, kind, subjectKind, value string) (string, error) {
	if kind != "delete" && kind != "export" {
		return "", errors.New("invalid job kind")
	}
	if subjectKind != "project" && subjectKind != "user" && subjectKind != "visitor" {
		return "", errors.New("subject must be project, user or visitor")
	}
	if subjectKind == "project" {
		value = "*"
	} else if strings.TrimSpace(value) == "" || len(value) > 256 {
		return "", errors.New("subject ID required, at most 256 bytes")
	}
	if subjectKind == "visitor" {
		id, err := uuid.Parse(value)
		if err != nil {
			return "", errors.New("visitor UUID required")
		}
		value = id.String()
	}
	tx, err := s.begin(ctx, scope)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(context.Background())
	var valid bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM neksora_ingestion.projects WHERE organization_id=$1 AND id=$2 AND environment=$3)", scope.args()...).Scan(&valid); err != nil {
		return "", err
	}
	if !valid {
		return "", errors.New("project scope not found")
	}
	if kind == "delete" {
		if _, err = insertMarker(ctx, tx, scope, subjectKind, value); err != nil {
			return "", err
		}
		// User alias discovery is a durable job stage: broker/database outages
		// must not prevent the primary suppression marker from committing.
		if subjectKind != "user" {
			value = ""
		}

	}
	id, err := insertJob(ctx, tx, scope, kind, subjectKind, value)
	if err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

type Job struct {
	ID string `json:"id"`
	Scope
	Kind     string `json:"kind"`
	State    string `json:"state"`
	Attempts int    `json:"attempts"`
	Error    string `json:"error,omitempty"`
	Artifact string `json:"artifact,omitempty"`
}

func (s *Service) Jobs(ctx context.Context) ([]Job, error) {
	rows, err := s.Pool.Query(ctx, "SELECT id::text,organization_id::text,project_id::text,environment,kind,state,attempts,last_error,artifact FROM neksora_lifecycle.jobs ORDER BY created_at DESC LIMIT 100")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	jobs := []Job{}
	for rows.Next() {
		var j Job
		if err = rows.Scan(&j.ID, &j.OrganizationID, &j.ProjectID, &j.Environment, &j.Kind, &j.State, &j.Attempts, &j.Error, &j.Artifact); err != nil {
			return nil, err
		}
		jobs = append(jobs, j)
	}
	return jobs, rows.Err()
}
func artifactName(id string) string { return id + ".jsonl" }
func (s *Service) expireExports(ctx context.Context, tx pgx.Tx, scope *Scope) error {
	query := "SELECT id::text FROM neksora_lifecycle.jobs WHERE kind='export' AND ((state='complete' AND expires_at<=now()) OR (state='pending' AND created_at<=now()-interval '7 days'))"
	args := []any{}
	if scope != nil {
		query = "SELECT id::text FROM neksora_lifecycle.jobs WHERE kind='export' AND state IN ('pending','complete') AND organization_id=$1 AND project_id=$2 AND environment=$3"
		args = scope.args()
	}
	rows, err := tx.Query(ctx, query+" FOR UPDATE SKIP LOCKED", args...)
	if err != nil {
		return err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, id := range ids {
		if _, err = uuid.Parse(id); err != nil {
			return err
		}
		for _, suffix := range []string{"", ".part"} {
			if err = os.Remove(filepath.Join(s.ExportDir, artifactName(id)+suffix)); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
		if _, err = tx.Exec(ctx, "UPDATE neksora_lifecycle.jobs SET state='expired',artifact='',subject_value='' WHERE id=$1", id); err != nil {
			return err
		}
	}
	return nil
}
func (s *Service) RunOne(ctx context.Context) (bool, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(context.Background())
	if err = s.expireExports(ctx, tx, nil); err != nil {
		return false, err
	}
	var id, kind, subjectKind, value string
	var scope Scope
	err = tx.QueryRow(ctx, "SELECT id::text,organization_id::text,project_id::text,environment,kind,subject_kind,subject_value FROM neksora_lifecycle.jobs WHERE state='pending' AND next_attempt_at<=now() AND (kind='delete' OR created_at>now()-interval '7 days') ORDER BY CASE kind WHEN 'delete' THEN 0 ELSE 1 END,created_at LIMIT 1 FOR UPDATE SKIP LOCKED").Scan(&id, &scope.OrganizationID, &scope.ProjectID, &scope.Environment, &kind, &subjectKind, &value)
	if errors.Is(err, pgx.ErrNoRows) {
		if err = s.expireExports(ctx, tx, nil); err != nil {
			return false, err
		}
		return false, tx.Commit(ctx)
	}
	if err != nil {
		return false, err
	}
	var acquired bool
	if err = tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock($1)", scope.lock()).Scan(&acquired); err != nil {
		return true, err
	}
	if !acquired {
		return false, tx.Commit(ctx)
	}
	prepared := false
	work := func() error {
		if kind == "delete" && subjectKind == "user" && value != "" {
			aliases, err := s.Storage.VisitorAliases(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, value)
			if err != nil {
				return err
			}
			pending, err := s.Broker.Aliases(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, value)
			if err != nil {
				return err
			}
			aliases = append(aliases, pending...)
			for _, visitor := range aliases {
				if _, err = insertMarker(ctx, tx, scope, "visitor", visitor); err != nil {
					return err
				}
			}
			prepared = true
			return nil
		}
		blocked, err := markers(ctx, tx, scope, nil)
		if err != nil {
			return err
		}
		if kind == "delete" {
			keys := []string{}
			for key := range blocked {
				keys = append(keys, key)
			}
			if err = s.Storage.DeleteSuppressed(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, keys); err != nil {
				return err
			}
			if err = deleteIdentity(ctx, tx, scope, keys); err != nil {
				return err
			}
			if err = s.Broker.Redact(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, blocked); err != nil {
				return err
			}
			return s.expireExports(ctx, tx, &scope)
		}
		// Drain suppression into physical deletion before exporting, even when its
		// deletion job was claimed concurrently by another worker.
		keys := []string{}
		for key := range blocked {
			keys = append(keys, key)
		}
		if len(keys) > 0 {
			if err = s.Storage.DeleteSuppressed(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, keys); err != nil {
				return err
			}
		}
		return s.Storage.Export(ctx, scope.OrganizationID, scope.ProjectID, scope.Environment, subjectKind, value, filepath.Join(s.ExportDir, artifactName(id)))
	}
	if err = work(); err != nil {
		tx.Rollback(context.Background())
		retry, done := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer done()
		_, _ = s.Pool.Exec(retry, "UPDATE neksora_lifecycle.jobs SET attempts=attempts+1,last_error='operation_failed',next_attempt_at=now()+interval '1 minute' WHERE id=$1 AND state='pending'", id)
		return true, errors.New("lifecycle job failed; retained for retry")
	}
	if prepared {
		if _, err = tx.Exec(ctx, "UPDATE neksora_lifecycle.jobs SET subject_value='',attempts=attempts+1,last_error='' WHERE id=$1", id); err != nil {
			return true, err
		}
		return true, tx.Commit(ctx)
	}
	artifact := ""
	if kind == "export" {
		artifact = artifactName(id)
	}
	if _, err = tx.Exec(ctx, "UPDATE neksora_lifecycle.jobs SET state='complete',attempts=attempts+1,last_error='',subject_value='',completed_at=now(),expires_at=CASE WHEN kind='export' THEN now()+interval '7 days' ELSE NULL END,artifact=$2 WHERE id=$1", id, artifact); err != nil {
		return true, err
	}
	return true, tx.Commit(ctx)
}

// Guard serializes a durable downstream operation (including replay) with policy.
func (s *Service) Guard(ctx context.Context, e contracts.Envelope, action func(contracts.Envelope) error) error {
	scope := Scope{e.OrganizationID, e.ProjectID, e.Environment}
	tx, err := s.begin(ctx, scope)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	e, err = s.filterTx(ctx, tx, scope, e)
	if err != nil {
		return err
	}
	if err = action(e); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func (s *Service) PublishDeadLetter(ctx context.Context, d processing.DeadLetter) error {
	var e contracts.Envelope
	// Apply deletion policy even to a JSON-decodable batch that failed the event
	// contract. Unscoped/malformed bytes cannot be safely attributed to a tenant.
	if json.Unmarshal(d.Data, &e) != nil || (Scope{e.OrganizationID, e.ProjectID, e.Environment}).Validate() != nil {
		return s.Broker.PublishDeadLetter(ctx, d)
	}
	return s.Guard(ctx, e, func(filtered contracts.Envelope) error {
		if len(filtered.Events) == 0 {
			return nil
		}
		if len(filtered.Events) == len(e.Events) {
			return s.Broker.PublishDeadLetter(ctx, d)
		}
		raw, err := json.Marshal(filtered)
		if err != nil {
			return err
		}
		d.Data = raw
		return s.Broker.PublishDeadLetter(ctx, d)
	})
}
func (s *Service) Run(ctx context.Context, log *slog.Logger) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		cleanup, cancel := context.WithTimeout(ctx, 30*time.Second)
		if err := s.expireIdentity(cleanup); err != nil {
			log.Warn("identity retention maintenance failed")
		}
		cancel()
		for i := 0; i < 10 && ctx.Err() == nil; i++ {
			work, cancel := context.WithTimeout(ctx, 2*time.Minute)
			ran, err := s.RunOne(work)
			cancel()
			if err != nil {
				log.Warn("lifecycle maintenance failed; pending work will retry")
				break
			}
			if !ran {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func MigrationLock(ctx context.Context, pool *pgxpool.Pool, key string, run func() error) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	sum := sha256.Sum256([]byte("clickhouse-migration:" + key))
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(binary.BigEndian.Uint64(sum[:8]))); err != nil {
		return err
	}
	if err = run(); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

package collection

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"github.com/neksora/neksora/packages/contracts"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var ErrKey = errors.New("collection key is unknown, revoked, or disabled")

type Project struct {
	ID, OrganizationID, Environment string
	Origins                         []string
	AllowIdentified                 bool
	AllowEmail                      bool
	EventsPerMinute                 int
}

func (p Project) Allows(origin string) bool {
	for _, v := range p.Origins {
		if origin == v {
			return true
		}
	}
	return false
}

type Store interface {
	Resolve(context.Context, string) (Project, error)
	Reserve(context.Context, Project, int) (bool, error)
	OriginAllowed(context.Context, string) (bool, error)
	Ready(context.Context) error
}
type DB interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}
type Postgres struct{ Pool DB }

func (s Postgres) Resolve(ctx context.Context, key string) (Project, error) {
	hash := sha256.Sum256([]byte(key))
	var p Project
	err := s.Pool.QueryRow(ctx, `SELECT p.id::text,p.organization_id::text,p.environment,p.allowed_origins,p.allow_identified,p.allow_user_email,p.events_per_minute
 FROM neksora_ingestion.collection_keys k JOIN neksora_ingestion.projects p ON p.id=k.project_id
 WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND p.enabled`, hash[:]).Scan(&p.ID, &p.OrganizationID, &p.Environment, &p.Origins, &p.AllowIdentified, &p.AllowEmail, &p.EventsPerMinute)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, ErrKey
	}
	return p, err
}
func (s Postgres) Reserve(ctx context.Context, p Project, count int) (bool, error) {
	if count > p.EventsPerMinute {
		return false, nil
	}
	var n int
	err := s.Pool.QueryRow(ctx, `INSERT INTO neksora_ingestion.rate_limits AS r(project_id,window_start,event_count)
 VALUES ($1,date_trunc('minute',statement_timestamp()),$2)
 ON CONFLICT(project_id) DO UPDATE SET
 window_start=EXCLUDED.window_start,
 event_count=CASE WHEN r.window_start=EXCLUDED.window_start THEN r.event_count+EXCLUDED.event_count ELSE EXCLUDED.event_count END
 WHERE r.window_start<>EXCLUDED.window_start OR r.event_count <= $3-EXCLUDED.event_count
 RETURNING event_count`, p.ID, count, p.EventsPerMinute).Scan(&n)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}
func (s Postgres) OriginAllowed(ctx context.Context, origin string) (bool, error) {
	var allowed bool
	err := s.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM neksora_ingestion.projects p WHERE p.enabled AND $1=ANY(p.allowed_origins)
 AND EXISTS(SELECT 1 FROM neksora_ingestion.collection_keys k WHERE k.project_id=p.id AND k.revoked_at IS NULL))`, origin).Scan(&allowed)
	return allowed, err
}
func (s Postgres) Ready(ctx context.Context) error {
	if _, err := s.Pool.Exec(ctx, `SELECT allow_user_email FROM neksora_ingestion.projects LIMIT 0`); err != nil {
		return err
	}
	if _, err := s.Pool.Exec(ctx, `SELECT key_hash FROM neksora_ingestion.server_keys LIMIT 0`); err != nil {
		return err
	}
	_, err := s.Pool.Exec(ctx, `SELECT subject_hash FROM neksora_lifecycle.tombstones LIMIT 0`)
	return err
}

// Filter implements the same durable suppression policy as the worker. Failed
// policy reads reject collection rather than accepting data we cannot govern.
func (s Postgres) Filter(ctx context.Context, p Project, events []Event) ([]Event, error) {
	keys := []string{}
	for _, event := range events {
		keys = append(keys, contracts.SubjectKeys(event)...)
	}
	var raw []byte
	if err := s.Pool.QueryRow(ctx, `SELECT COALESCE(json_agg(subject_hash),'[]'::json) FROM neksora_lifecycle.tombstones WHERE organization_id=$1 AND project_id=$2 AND environment=$3 AND subject_hash=ANY($4::text[])`, p.OrganizationID, p.ID, p.Environment, keys).Scan(&raw); err != nil {
		return nil, err
	}
	var matched []string
	if err := json.Unmarshal(raw, &matched); err != nil {
		return nil, err
	}
	blocked := map[string]bool{}
	for _, key := range matched {
		blocked[key] = true
	}
	for _, event := range events {
		if event.UserID != "" && event.AnonymousID != "" && blocked[contracts.SubjectHash("user", event.UserID)] && !blocked[contracts.SubjectHash("visitor", event.AnonymousID)] {
			_, err := s.Pool.Exec(ctx, `WITH marker AS (
    INSERT INTO neksora_lifecycle.tombstones(organization_id,project_id,environment,subject_hash) VALUES($1,$2,$3,$4)
    ON CONFLICT DO NOTHING RETURNING organization_id,project_id,environment)
    INSERT INTO neksora_lifecycle.jobs(id,organization_id,project_id,environment,kind,subject_kind)
    SELECT gen_random_uuid(),organization_id,project_id,environment,'delete','visitor' FROM marker`, p.OrganizationID, p.ID, p.Environment, contracts.SubjectHash("visitor", event.AnonymousID))
			if err != nil {
				return nil, err
			}
			blocked[contracts.SubjectHash("visitor", event.AnonymousID)] = true
		}
	}
	kept := make([]Event, 0, len(events))
	for _, event := range events {
		if !contracts.Suppressed(event, blocked) {
			kept = append(kept, event)
		}
	}
	return kept, nil
}

// ResolveServer only accepts scoped, unexpired server credentials. Browser keys
// and origin eligibility play no part in this authentication path.
func (s Postgres) ResolveServer(ctx context.Context, key string) (Project, error) {
	hash := sha256.Sum256([]byte(key))
	var p Project
	err := s.Pool.QueryRow(ctx, `SELECT p.id::text,p.organization_id::text,p.environment,p.allowed_origins,p.allow_identified,p.allow_user_email,p.events_per_minute
 FROM neksora_ingestion.server_keys k JOIN neksora_ingestion.projects p ON p.id=k.project_id
 WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND k.expires_at>now() AND 'events:write'=ANY(k.scopes) AND p.enabled`, hash[:]).Scan(&p.ID, &p.OrganizationID, &p.Environment, &p.Origins, &p.AllowIdentified, &p.AllowEmail, &p.EventsPerMinute)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, ErrKey
	}
	return p, err
}

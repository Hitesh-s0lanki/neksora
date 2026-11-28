package collection

import (
	"context"
	"crypto/sha256"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var ErrKey = errors.New("collection key is unknown, revoked, or disabled")

type Project struct {
	ID, OrganizationID, Environment string
	Origins                         []string
	AllowIdentified                 bool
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
	err := s.Pool.QueryRow(ctx, `SELECT p.id::text,p.organization_id::text,p.environment,p.allowed_origins,p.allow_identified,p.events_per_minute
 FROM neksora_ingestion.collection_keys k JOIN neksora_ingestion.projects p ON p.id=k.project_id
 WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND p.enabled`, hash[:]).Scan(&p.ID, &p.OrganizationID, &p.Environment, &p.Origins, &p.AllowIdentified, &p.EventsPerMinute)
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
	_, err := s.Pool.Exec(ctx, `SELECT key_hash FROM neksora_ingestion.collection_keys LIMIT 0`)
	return err
}

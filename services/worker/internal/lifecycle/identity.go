package lifecycle

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/neksora/neksora/packages/contracts"
)

// identityTx runs under the same scope lock as writes, deletion and replay.
// Deterministic customer IDs and event-ordered upserts make retries safe even
// when ClickHouse succeeds and the PostgreSQL transaction later rolls back.
func identityTx(ctx context.Context, tx pgx.Tx, scope Scope, e contracts.Envelope) (contracts.Envelope, error) {
	var allowEmail bool
	if err := tx.QueryRow(ctx, `SELECT allow_identified AND allow_user_email FROM neksora_ingestion.projects WHERE organization_id=$1 AND id=$2 AND environment=$3 FOR SHARE`, scope.args()...).Scan(&allowEmail); err != nil {
		return e, err
	}
	for i := range e.Events {
		event := &e.Events[i]
		// Filter copies event structs, but caller-owned maps must not be mutated.
		properties := make(map[string]json.RawMessage, len(event.Properties))
		for k, v := range event.Properties {
			properties[k] = v
		}
		event.Properties = properties
		eventContext := make(map[string]json.RawMessage, len(event.Context))
		for k, v := range event.Context {
			eventContext[k] = v
		}
		event.Context = eventContext
		if event.Mode != "identified" || event.UserID == "" {
			continue
		}
		customer := contracts.CustomerID(scope.OrganizationID, scope.ProjectID, scope.Environment, event.UserID)
		if event.AnonymousID != "" {
			var bound string
			args := append(scope.args(), event.AnonymousID, event.UserID, event.ID, event.Timestamp)
			err := tx.QueryRow(ctx, `INSERT INTO neksora_identity.visitor_bindings AS b
    (organization_id,project_id,environment,anonymous_id,user_id,first_event_id,last_seen_at)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(organization_id,project_id,environment,anonymous_id)
    DO UPDATE SET last_seen_at=CASE WHEN b.user_id=EXCLUDED.user_id THEN greatest(b.last_seen_at,EXCLUDED.last_seen_at) ELSE b.last_seen_at END RETURNING user_id`, args...).Scan(&bound)
			if err != nil {
				return e, err
			}
			if bound != event.UserID {
				// Preserve this explicit account's event, but never attach it to another
				// account's visitor or session. The first binding remains authoritative.
				event.AnonymousID = ""
				delete(event.Context, "session")
				delete(event.Context, "visitor_type")
				event.Context["identity_conflict"] = json.RawMessage("true")
			}
		}
		email, update, err := contracts.IdentifyEmail(*event)
		if err != nil {
			return e, err
		}
		if !allowEmail || !e.EmailAllowed {
			delete(event.Properties, "email")
			email = nil
			update = false
		}
		var emailTime any
		var emailEvent any
		if update {
			emailTime = event.Timestamp
			emailEvent = event.ID
		}
		args := append(scope.args(), event.UserID, customer, email, emailTime, emailEvent, event.Timestamp, update)
		_, err = tx.Exec(ctx, `INSERT INTO neksora_identity.customer_profiles AS p
   (organization_id,project_id,environment,user_id,customer_id,email,email_timestamp,email_event_id,last_seen_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
   ON CONFLICT(organization_id,project_id,environment,user_id) DO UPDATE SET
   last_seen_at=greatest(p.last_seen_at,EXCLUDED.last_seen_at),
   email=CASE WHEN $10 AND (p.email_timestamp IS NULL OR (EXCLUDED.email_timestamp,EXCLUDED.email_event_id)>(p.email_timestamp,p.email_event_id)) THEN EXCLUDED.email ELSE p.email END,
   email_timestamp=CASE WHEN $10 AND (p.email_timestamp IS NULL OR (EXCLUDED.email_timestamp,EXCLUDED.email_event_id)>(p.email_timestamp,p.email_event_id)) THEN EXCLUDED.email_timestamp ELSE p.email_timestamp END,
   email_event_id=CASE WHEN $10 AND (p.email_timestamp IS NULL OR (EXCLUDED.email_timestamp,EXCLUDED.email_event_id)>(p.email_timestamp,p.email_event_id)) THEN EXCLUDED.email_event_id ELSE p.email_event_id END`, args...)
		if err != nil {
			return e, err
		}
	}
	return e, nil
}

func deleteIdentity(ctx context.Context, tx pgx.Tx, scope Scope, keys []string) error {
	// PostgreSQL text cannot contain NUL; build the exact SubjectHash bytes as bytea.
	userHash := `encode(sha256(convert_to('user','UTF8') || decode('00','hex') || convert_to(user_id,'UTF8')),'hex')`
	visitorHash := `encode(sha256(convert_to('visitor','UTF8') || decode('00','hex') || convert_to(anonymous_id::text,'UTF8')),'hex')`
	args := append(scope.args(), keys, contracts.SubjectHash("project", "*"))
	_, err := tx.Exec(ctx, `DELETE FROM neksora_identity.customer_profiles WHERE organization_id=$1 AND project_id=$2 AND environment=$3 AND ($5=ANY($4::text[]) OR `+userHash+`=ANY($4::text[]) OR user_id IN (SELECT user_id FROM neksora_identity.visitor_bindings WHERE organization_id=$1 AND project_id=$2 AND environment=$3 AND `+visitorHash+`=ANY($4::text[])))`, args...)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM neksora_identity.visitor_bindings WHERE organization_id=$1 AND project_id=$2 AND environment=$3 AND ($5=ANY($4::text[]) OR `+userHash+`=ANY($4::text[]) OR `+visitorHash+`=ANY($4::text[]))`, args...)
	return err
}
func (s *Service) expireIdentity(ctx context.Context) error {
	cutoff := time.Now().Add(-contracts.EventRetention)
	// Email age is independent of recent non-identify activity.
	if _, err := s.Pool.Exec(ctx, `UPDATE neksora_identity.customer_profiles SET email=NULL WHERE email_timestamp<$1`, cutoff); err != nil {
		return err
	}
	if _, err := s.Pool.Exec(ctx, `DELETE FROM neksora_identity.customer_profiles WHERE last_seen_at<$1`, cutoff); err != nil {
		return err
	}
	_, err := s.Pool.Exec(ctx, `DELETE FROM neksora_identity.visitor_bindings WHERE last_seen_at<$1`, cutoff)
	return err
}

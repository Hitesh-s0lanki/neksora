package collection

import (
	"context"
	"net/http"
	"time"
)

type diagnosticWriter struct {
	http.ResponseWriter
	status int
	code   string
}

func (w *diagnosticWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

type diagnosticStore interface {
	RecordOutcome(context.Context, Project, []string, bool, string) error
}

// Telemetry is best effort after a durable broker acknowledgement. An unavailable
// diagnostics table must never turn an accepted delivery into a rejected response.
func (a *API) recordOutcome(ctx context.Context, p Project, batch *Batch, w *diagnosticWriter) {
	store, ok := a.Store.(diagnosticStore)
	if !ok {
		return
	}
	ids := []string{}
	if w.status == http.StatusAccepted {
		for _, event := range batch.Events {
			ids = append(ids, event.ID)
		}
	}
	work, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
	defer cancel()
	if err := store.RecordOutcome(work, p, ids, w.status == http.StatusAccepted, w.code); err != nil {
		a.Log.Warn("collection diagnostics unavailable")
	}
}

func (s Postgres) RecordOutcome(ctx context.Context, p Project, ids []string, accepted bool, code string) error {
	// Only rejections with a resolved tenant and a server-owned code are recorded.
	allowed := map[string]bool{
		"origin_not_allowed_for_project": true, "identified_collection_disabled": true,
		"lifecycle_policy_unavailable": true, "quota_unavailable": true,
		"project_rate_limit": true, "enrichment_invalid": true, "broker_unavailable": true,
	}
	if !accepted && !allowed[code] {
		return nil
	}
	eventCount := len(ids)
	if len(ids) > 200 {
		ids = ids[:200]
	}
	acceptedN, rejectedN := 0, 1
	if accepted {
		acceptedN, rejectedN = 1, 0
	}
	_, err := s.Pool.Exec(ctx, `INSERT INTO neksora_ingestion.collection_diagnostics AS d
      (organization_id,project_id,environment,accepted_batches,accepted_events,rejected_batches,
       last_accepted_at,last_rejected_at,last_error_code,recent_event_ids)
      VALUES ($1,$2,$3,$4::bigint,$5::bigint,$6::bigint,CASE WHEN $4::bigint=1 THEN now() END,
              CASE WHEN $6::bigint=1 THEN now() END,$7,$8::uuid[])
      ON CONFLICT(project_id,environment) DO UPDATE SET
        accepted_batches=d.accepted_batches+EXCLUDED.accepted_batches,
        accepted_events=d.accepted_events+EXCLUDED.accepted_events,
        rejected_batches=d.rejected_batches+EXCLUDED.rejected_batches,
        last_accepted_at=coalesce(EXCLUDED.last_accepted_at,d.last_accepted_at),
        last_rejected_at=coalesce(EXCLUDED.last_rejected_at,d.last_rejected_at),
        last_error_code=CASE WHEN EXCLUDED.rejected_batches=1 THEN EXCLUDED.last_error_code ELSE d.last_error_code END,
        recent_event_ids=CASE WHEN EXCLUDED.accepted_batches=1 THEN EXCLUDED.recent_event_ids WHEN d.last_accepted_at>now()-interval '1 day' THEN d.recent_event_ids ELSE '{}'::uuid[] END`,
		p.OrganizationID, p.ID, p.Environment, acceptedN, eventCount, rejectedN, code, ids)
	return err
}

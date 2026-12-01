-- Bounded operational diagnostics only: no keys, IPs, event payloads or identities.
CREATE TABLE neksora_ingestion.collection_diagnostics (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id) ON DELETE CASCADE,
    environment text NOT NULL CHECK (environment IN ('test','production')),
    accepted_batches bigint NOT NULL DEFAULT 0,
    accepted_events bigint NOT NULL DEFAULT 0,
    rejected_batches bigint NOT NULL DEFAULT 0,
    last_accepted_at timestamptz,
    last_rejected_at timestamptz,
    last_error_code text NOT NULL DEFAULT '',
    recent_event_ids uuid[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (project_id,environment),
    CHECK (cardinality(recent_event_ids) <= 200)
);

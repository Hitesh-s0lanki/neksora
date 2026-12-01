-- Saved aggregate evidence and recommendations, never raw customer records.
CREATE TABLE neksora_backend.marketing_settings (
    project_id uuid PRIMARY KEY REFERENCES neksora_ingestion.projects(id) ON DELETE CASCADE,
    enabled boolean NOT NULL DEFAULT true,
    timezone text NOT NULL DEFAULT 'Asia/Kolkata',
    conversion_events text[] NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE neksora_backend.marketing_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id) ON DELETE CASCADE,
    project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id) ON DELETE CASCADE,
    environment text NOT NULL CHECK (environment IN ('test', 'production')),
    kind text NOT NULL CHECK (kind IN ('daily', 'weekly', 'monthly')),
    period_start timestamptz NOT NULL,
    period_end timestamptz NOT NULL CHECK (period_end > period_start),
    timezone text NOT NULL,
    status text NOT NULL CHECK (status IN ('running','complete','insufficient_data','failed')),
    attempts integer NOT NULL DEFAULT 1,
    lease_token uuid NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    error_code text,
    payload jsonb,
    UNIQUE (project_id, environment, kind, period_start, period_end, timezone)
);
CREATE INDEX marketing_reports_project_time
    ON neksora_backend.marketing_reports(project_id, period_end DESC, kind);

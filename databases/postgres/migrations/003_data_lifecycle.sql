-- Permanent suppression markers: do not expire or restore analytics without them.
CREATE SCHEMA neksora_lifecycle;
CREATE TABLE neksora_lifecycle.tombstones (
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    environment text NOT NULL CHECK (environment IN ('test','production')),
    subject_hash text NOT NULL CHECK (length(subject_hash)=64),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, project_id, environment, subject_hash)
);
CREATE TABLE neksora_lifecycle.jobs (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    environment text NOT NULL CHECK (environment IN ('test','production')),
    kind text NOT NULL CHECK (kind IN ('delete','export')),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','complete','expired')),
    subject_kind text NOT NULL CHECK (subject_kind IN ('project','user','visitor')),
    -- Temporary operator request, cleared when the job finishes.
    subject_value text NOT NULL DEFAULT '',
    attempts integer NOT NULL DEFAULT 0,
    last_error text NOT NULL DEFAULT '',
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    expires_at timestamptz,
    artifact text NOT NULL DEFAULT ''
);
CREATE INDEX lifecycle_pending ON neksora_lifecycle.jobs(next_attempt_at) WHERE state='pending';

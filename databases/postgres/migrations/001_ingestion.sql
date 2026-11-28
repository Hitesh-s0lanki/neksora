-- Additive migration. Operational metadata only; event payloads live in JetStream.
CREATE SCHEMA IF NOT EXISTS neksora_ingestion;
CREATE TABLE neksora_ingestion.organizations (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE neksora_ingestion.projects (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id),
    name text NOT NULL,
    environment text NOT NULL CHECK (environment IN ('test', 'production')),
    enabled boolean NOT NULL DEFAULT true,
    allowed_origins text[] NOT NULL,
    allow_identified boolean NOT NULL DEFAULT false,
    events_per_minute integer NOT NULL DEFAULT 6000 CHECK (events_per_minute > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, name, environment)
);
CREATE TABLE neksora_ingestion.collection_keys (
    key_hash bytea PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id),
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
-- One bounded rate-limit row per project, shared across ingestion replicas.
CREATE TABLE neksora_ingestion.rate_limits (
    project_id uuid PRIMARY KEY REFERENCES neksora_ingestion.projects(id),
    window_start timestamptz NOT NULL,
    event_count integer NOT NULL CHECK (event_count >= 0)
);

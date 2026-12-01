CREATE TABLE neksora_ingestion.server_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id),
    name text NOT NULL,
    key_hash bytea NOT NULL UNIQUE CHECK (octet_length(key_hash)=32),
    prefix text NOT NULL,
    scopes text[] NOT NULL DEFAULT ARRAY['events:write'],
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);
CREATE INDEX server_keys_project ON neksora_ingestion.server_keys(project_id);

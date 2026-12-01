-- Backend operations stay in the same PostgreSQL transaction as their audit record.
CREATE TABLE neksora_backend.audit_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid,
    actor_user_id text NOT NULL,
    action text NOT NULL,
    resource_path text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_project_time ON neksora_backend.audit_records(project_id, created_at DESC);

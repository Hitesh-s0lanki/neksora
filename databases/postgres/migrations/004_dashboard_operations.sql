-- Backend operations stay in the same PostgreSQL transaction as their audit record.
CREATE TABLE neksora_backend.audit_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid,
    actor_user_id text NOT NULL,
    action text NOT NULL,
    resource_path text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_organization_time ON neksora_backend.audit_records(organization_id, created_at DESC);

CREATE TABLE neksora_backend.invitations (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id) ON DELETE CASCADE,
    email text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin','member')),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','revoked')),
    created_by text NOT NULL,
    accepted_by text,
    clerk_invitation_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE UNIQUE INDEX invitations_pending_email ON neksora_backend.invitations(organization_id, email) WHERE state='pending';

-- Clerk owns identities and sessions; PostgreSQL owns application tenancy.
CREATE SCHEMA neksora_backend;
CREATE TABLE neksora_backend.memberships (
    organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id),
    user_id text NOT NULL CHECK (user_id LIKE 'user_%'),
    role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX memberships_user ON neksora_backend.memberships(user_id, organization_id);
-- Existing CLI-provisioned projects remain unowned until explicitly adopted by an operator.
ALTER TABLE neksora_ingestion.collection_keys
    ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN name text NOT NULL DEFAULT 'Collection key',
    ADD COLUMN prefix text NOT NULL DEFAULT '',
    ADD COLUMN created_by text,
    ADD CONSTRAINT collection_keys_id_unique UNIQUE (id);

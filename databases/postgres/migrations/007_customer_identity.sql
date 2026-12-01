-- Email collection is independently opt-in. No raw identity is an auth credential.
ALTER TABLE neksora_ingestion.projects ADD COLUMN allow_user_email boolean NOT NULL DEFAULT false;
CREATE SCHEMA IF NOT EXISTS neksora_identity;
CREATE TABLE neksora_identity.customer_profiles (
 organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id),
 project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id) ON DELETE CASCADE,
 environment text NOT NULL CHECK(environment IN ('test','production')),
 user_id text NOT NULL CHECK(octet_length(user_id) BETWEEN 1 AND 256),
 customer_id uuid NOT NULL,
 email text,
 email_timestamp timestamptz,
 email_event_id uuid,
 last_seen_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,project_id,environment,user_id),
 UNIQUE(organization_id,project_id,environment,customer_id)
);
CREATE TABLE neksora_identity.visitor_bindings (
 organization_id uuid NOT NULL REFERENCES neksora_ingestion.organizations(id),
 project_id uuid NOT NULL REFERENCES neksora_ingestion.projects(id) ON DELETE CASCADE,
 environment text NOT NULL CHECK(environment IN ('test','production')),
 anonymous_id uuid NOT NULL,
 user_id text NOT NULL,
 first_event_id uuid NOT NULL,
 last_seen_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,project_id,environment,anonymous_id)
);
CREATE INDEX customer_profiles_expiry ON neksora_identity.customer_profiles(last_seen_at);
CREATE INDEX visitor_bindings_expiry ON neksora_identity.visitor_bindings(last_seen_at);

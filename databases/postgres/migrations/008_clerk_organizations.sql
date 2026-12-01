-- Keep analytics tenant UUIDs stable while Clerk owns team access.
ALTER TABLE neksora_ingestion.organizations
    ADD COLUMN clerk_organization_id text UNIQUE;

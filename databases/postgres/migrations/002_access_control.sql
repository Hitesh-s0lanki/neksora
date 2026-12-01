-- Clerk owns identities and sessions; project ownership lives on the project row.
CREATE SCHEMA neksora_backend;
ALTER TABLE neksora_ingestion.collection_keys
    ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN name text NOT NULL DEFAULT 'Collection key',
    ADD COLUMN prefix text NOT NULL DEFAULT '',
    ADD COLUMN created_by text,
    ADD CONSTRAINT collection_keys_id_unique UNIQUE (id);

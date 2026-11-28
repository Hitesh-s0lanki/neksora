-- Stable hash partitions keep duplicates together even if timestamps differ.
CREATE TABLE IF NOT EXISTS {database}.events_raw
(
    organization_id UUID,
    project_id UUID,
    environment LowCardinality(String),
    event_id UUID,
    schema_version UInt16,
    timestamp DateTime64(3, 'UTC'),
    received_at DateTime64(6, 'UTC'),
    version UInt64,
    type LowCardinality(String),
    name String,
    mode LowCardinality(String),
    anonymous_id String,
    user_id String,
    group_id String,
    properties String,
    context String,
    sdk_name String,
    sdk_version String
)
ENGINE = ReplacingMergeTree(version)
PARTITION BY cityHash64(project_id, event_id) % 16
ORDER BY (organization_id, project_id, event_id);

-- Analytics must use this view (or FINAL), not raw counts before merges.
CREATE VIEW IF NOT EXISTS {database}.events AS
SELECT organization_id, project_id, environment, event_id, schema_version,
       timestamp, received_at, type, name, mode, anonymous_id, user_id, group_id,
       properties, context, sdk_name, sdk_version
FROM {database}.events_raw FINAL;

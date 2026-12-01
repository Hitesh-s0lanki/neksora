-- Logical expiry applies immediately; physical TTL removal happens during merges.
ALTER TABLE {database}.events_raw MODIFY TTL toDateTime(timestamp) + INTERVAL 90 DAY DELETE;
CREATE OR REPLACE VIEW {database}.events AS
SELECT organization_id, project_id, environment, event_id, schema_version,
       timestamp, received_at, type, name, mode, anonymous_id, user_id, group_id,
       properties, context, sdk_name, sdk_version
FROM {database}.events_raw FINAL
WHERE timestamp >= now64(3) - INTERVAL 90 DAY;

-- Derived sessions remain consistent with deletions, expiry and event deduplication.
CREATE OR REPLACE VIEW {database}.sessions AS
SELECT organization_id, project_id, environment, session_id,
       min(timestamp) AS first_event_at, max(timestamp) AS last_event_at,
       dateDiff('millisecond',min(timestamp),max(timestamp)) AS duration_msec,
       count() AS events, countIf(type='page') AS pageviews,
       sumIf(JSONExtractUInt(properties,'engagement_time_msec'),name='user_engagement') AS engagement_time_msec,
       argMin(landing_page,tuple(timestamp,event_id)) AS landing_page,
       argMax(person_id,tuple(timestamp,event_id)) AS person_id,
       argMin(country_code,tuple(timestamp,event_id)) AS country_code,
       argMin(device_type,tuple(timestamp,event_id)) AS device_type,
       argMin(timezone,tuple(timestamp,event_id)) AS timezone
FROM {database}.analytics_events
WHERE session_id IS NOT NULL
GROUP BY organization_id, project_id, environment, session_id;

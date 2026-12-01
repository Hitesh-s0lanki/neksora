-- Ambiguous pre-login history stays unassigned, including historical conflicts.
CREATE OR REPLACE VIEW {database}.identity_links AS
SELECT organization_id,project_id,environment,anonymous_id,
 if(uniqExact(user_id)=1,any(user_id),'') AS linked_user_id,
 uniqExact(user_id)>1 AS identity_conflict
FROM {database}.events WHERE mode='identified' AND anonymous_id!='' AND user_id!=''
GROUP BY organization_id,project_id,environment,anonymous_id;

CREATE OR REPLACE VIEW {database}.analytics_events AS
SELECT e.*,
    nullIf(if(e.user_id!='',e.user_id,l.linked_user_id),'') AS resolved_user_id,
    lower(hex(SHA256(concat('neksora:customer:v1',char(0),lower(toString(e.organization_id)),char(0),lower(toString(e.project_id)),char(0),e.environment,char(0),ifNull(resolved_user_id,''))))) AS customer_hash,
    if(isNull(resolved_user_id),NULL,toUUID(concat(substring(customer_hash,1,8),'-',substring(customer_hash,9,4),'-8',substring(customer_hash,14,3),'-8',substring(customer_hash,18,3),'-',substring(customer_hash,21,12)))) AS customer_id,
    if(JSONExtractString(e.context,'source')='server','server','browser') AS collection_source,
    nullIf(multiIf(e.user_id != '', concat('user:', e.user_id),
                  l.linked_user_id != '', concat('user:', l.linked_user_id),
                  e.anonymous_id != '', concat('visitor:', e.anonymous_id), ''), '') AS person_id,
    nullIf(JSONExtractString(e.context, 'session', 'id'), '') AS session_id,
    JSONExtractUInt(e.context, 'session', 'number') AS session_number,
    JSONExtractString(e.context, 'session', 'started_at') AS session_started_at,
    JSONExtractString(e.context, 'session', 'landing_page') AS landing_page,
    JSONExtractString(e.context, 'visitor_type') AS visitor_type,
    JSONExtractString(e.context, 'timezone') AS timezone,
    JSONExtractInt(e.context, 'timezone_offset_minutes') AS timezone_offset_minutes,
    JSONHas(e.context, 'timezone_offset_minutes') AS has_timezone_offset,
    JSONExtractString(e.context, 'device', 'browser') AS browser,
    JSONExtractString(e.context, 'device', 'browser_version') AS browser_version,
    JSONExtractString(e.context, 'device', 'os') AS os,
    JSONExtractString(e.context, 'device', 'os_version') AS os_version,
    JSONExtractString(e.context, 'device', 'type') AS device_type,
    JSONExtractUInt(e.context, 'device', 'viewport_width') AS viewport_width,
    JSONExtractUInt(e.context, 'device', 'viewport_height') AS viewport_height,
    JSONExtractString(e.context, 'geo', 'status') AS geo_status,
    JSONExtractString(e.context, 'geo', 'country_code') AS country_code,
    JSONExtractString(e.context, 'geo', 'region') AS region,
    JSONExtractString(e.context, 'geo', 'city') AS city,
    JSONExtractString(e.context, 'geo', 'timezone') AS geo_timezone
FROM {database}.events AS e
LEFT JOIN {database}.identity_links AS l
ON e.organization_id = l.organization_id AND e.project_id = l.project_id
   AND e.environment = l.environment AND e.anonymous_id = l.anonymous_id;

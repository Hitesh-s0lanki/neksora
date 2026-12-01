"""Authorized, bounded reads of the retained, deduplicated ClickHouse views."""

import ssl
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator
from psycopg import Connection

from .access import authorize, project
from .auth import current_user
from .config import Settings, get_settings
from .db import connection

router = APIRouter(
    prefix="/v1/organizations/{organization_id}/projects/{project_id}/analytics",
    tags=["analytics"],
)


class Window(BaseModel):
    customer_id: UUID | None = None
    start: AwareDatetime = Field(default_factory=lambda: datetime.now(UTC) - timedelta(days=30))
    end: AwareDatetime = Field(default_factory=lambda: datetime.now(UTC))
    environment: Literal["test", "production"]

    timezone: str = Field(default="UTC", max_length=100)
    page_url: str | None = Field(default=None, max_length=2048)
    event_name: str | None = Field(default=None, max_length=256)
    country: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    device: Literal["desktop", "mobile", "tablet"] | None = None
    source: str | None = Field(default=None, max_length=256)
    medium: str | None = Field(default=None, max_length=256)
    campaign: str | None = Field(default=None, max_length=256)
    term: str | None = Field(default=None, max_length=256)
    content: str | None = Field(default=None, max_length=256)
    region: str | None = Field(default=None, max_length=256)
    city: str | None = Field(default=None, max_length=256)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value):
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Use a valid IANA timezone") from None
        return value

    @model_validator(mode="after")
    def valid_window(self):
        if self.end <= self.start or self.end - self.start > timedelta(days=90):
            raise ValueError("start must precede end by at most 90 days")
        return self


class Scope(BaseModel):
    organization_id: UUID
    project_id: UUID
    environment: Literal["test", "production"]


def authorized_scope(
    organization_id: UUID,
    project_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
) -> Scope:
    authorize(db, organization_id, user)
    row = project(db, organization_id, project_id)
    return Scope(
        organization_id=organization_id, project_id=project_id, environment=row["environment"]
    )


class AnalyticsResponse(BaseModel):
    start: datetime
    end: datetime
    environment: Literal["test", "production"]
    data: list[dict[str, Any]]


class Totals(BaseModel):
    events: int
    pageviews: int
    unique_users: int
    sessions: int


class TotalsResponse(AnalyticsResponse):
    data: list[Totals]


class ClickHouse:
    def __init__(self, settings: Settings):
        self.settings = settings

    def query(self, sql: str, params: dict) -> list[dict]:
        settings = self.settings
        if not settings.clickhouse_url:
            raise HTTPException(503, "Analytics database is not configured")
        try:
            tls = ssl.create_default_context(cafile=settings.clickhouse_ca_file)
            with httpx.Client(
                verify=tls,
                timeout=httpx.Timeout(
                    settings.clickhouse_timeout_seconds, connect=5, write=5, pool=5
                ),
                follow_redirects=False,
            ) as client:
                response = client.post(
                    settings.clickhouse_url,
                    auth=(settings.clickhouse_user, settings.clickhouse_password),
                    params={
                        "database": settings.clickhouse_database,
                        "readonly": "2",
                        "max_execution_time": str(settings.clickhouse_timeout_seconds),
                        "max_result_rows": "10000",
                        "result_overflow_mode": "throw",
                        "max_rows_to_read": "10000000",
                        "read_overflow_mode": "throw",
                        "max_memory_usage": "536870912",
                        "output_format_json_quote_64bit_integers": "0",
                        **{f"param_{key}": str(value) for key, value in params.items()},
                    },
                    content=sql + " FORMAT JSON",
                )
                response.raise_for_status()
                data = response.json()["data"]
                if not isinstance(data, list) or not all(isinstance(row, dict) for row in data):
                    raise ValueError("Invalid analytics response")
                return data
        except (httpx.HTTPError, ValueError, KeyError, TypeError, OSError):
            # Never expose credentials, SQL, response bodies or upstream URLs.
            raise HTTPException(503, "Analytics database unavailable") from None


def analytics_store(settings: Settings = Depends(get_settings)) -> ClickHouse:
    return ClickHouse(settings)


# All values, including tenant identifiers, are ClickHouse typed parameters.
TENANT = """organization_id = {organization_id:UUID} AND project_id = {project_id:UUID}
    AND environment = {environment:String}"""
EVENT_WINDOW = (
    TENANT
    + """ AND timestamp >= {start:DateTime64(3, 'UTC')}
    AND timestamp < {end:DateTime64(3, 'UTC')}"""
)
METRICS = """count() AS events, countIf(type = 'page') AS pageviews,
    uniqExact(person_id) AS unique_users, uniqExact(session_id) AS sessions"""


def execute(store: ClickHouse, scope: Scope, window: Window, sql: str, **extra):
    if window.environment != scope.environment:
        raise HTTPException(422, "environment must match the project's environment")
    params = {
        "organization_id": scope.organization_id,
        "project_id": scope.project_id,
        "environment": scope.environment,
        "start": window.start.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:23],
        "end": window.end.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:23],
        "report_timezone": window.timezone,
        **{
            key: getattr(window, key)
            for key in ("page_url", "event_name", "country", "device", "source", "medium", "campaign", "term", "content", "region", "city", "customer_id")
            if getattr(window, key) is not None
        },
        **extra,
    }
    filters = {
        "customer_id": "toString(customer_id)",
        "page_url": "JSONExtractString(context, 'page', 'url')",
        "event_name": "name",
        "country": "country_code",
        "device": "device_type",
        **{key: acquisition("utm_" + key) for key in ("source", "medium", "campaign", "term", "content")},
        "region": "region",
        "city": "city",
    }
    predicate = EVENT_WINDOW + "".join(
        f" AND {expression} = {{{key}:String}}"
        for key, expression in filters.items()
        if getattr(window, key) is not None
    )
    sql = sql.replace(EVENT_WINDOW, predicate)
    return AnalyticsResponse(
        start=window.start,
        end=window.end,
        environment=window.environment,
        data=store.query(sql, params),
    )


@router.get("/totals", response_model=TotalsResponse)
def totals(
    window: Annotated[Window, Query()],
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    return execute(
        store, scope, window, f"SELECT {METRICS} FROM analytics_events WHERE {EVENT_WINDOW}"
    )


@router.get("/trends", response_model=AnalyticsResponse)
def trends(
    window: Annotated[Window, Query()],
    interval: Literal["hour", "day", "week"] = "day",
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    bucket = {
        "hour": "toStartOfHour(timestamp, {report_timezone:String})",
        "day": "toStartOfDay(timestamp, {report_timezone:String})",
        "week": "toStartOfWeek(timestamp, 1, {report_timezone:String})",
    }[interval]
    return execute(
        store,
        scope,
        window,
        f"""SELECT {bucket} AS bucket, {METRICS}
        FROM analytics_events WHERE {EVENT_WINDOW} GROUP BY bucket ORDER BY bucket""",
    )


def acquisition(key: str) -> str:
    return (
        f"if(JSONHas(context, 'session'), JSONExtractString(context, 'session', 'campaign', '{key}'), "
        f"JSONExtractString(context, 'campaign', '{key}'))"
    )


# These expressions and aliases are static server-owned SQL, never query-string values.
BREAKDOWNS = {
    "pages": {"url": "JSONExtractString(context, 'page', 'url')"},
    "sources": {
        "source": acquisition("utm_source"),
        "medium": acquisition("utm_medium"),
        "referrer": "if(JSONHas(context, 'session'), JSONExtractString(context, 'session', 'referrer'), "
        "JSONExtractString(context, 'page', 'referrer'))",
    },
    "campaigns": {
        key.removeprefix("utm_"): acquisition(key)
        for key in ("utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content")
    },
    "devices": {"device_type": "device_type", "browser": "browser", "os": "os"},
    "geography": {"country_code": "country_code", "region": "region", "city": "city"},
}


class RealtimeResponse(BaseModel):
    start: datetime
    end: datetime
    environment: Literal["test", "production"]
    totals: dict[str, Any]
    minutes: list[dict[str, Any]]
    geography: list[dict[str, Any]]
    campaigns: list[dict[str, Any]]


@router.get("/realtime", response_model=RealtimeResponse)
def realtime(
    filters: Annotated[Window, Query()],
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    # One server clock snapshot for all reads; report date filters never move this window.
    end = datetime.now(UTC)
    window = filters.model_copy(update={"start": end - timedelta(minutes=30), "end": end})
    def read(sql):
        return execute(store, scope, window, sql).data

    totals = read(f"""SELECT {METRICS},
        countIf(person_id IS NULL) AS events_without_identity,
        countIf(geo_status != 'resolved') AS events_without_location
        FROM analytics_events WHERE {EVENT_WINDOW}""")[0]
    minutes = read(f"""SELECT toUnixTimestamp(toStartOfMinute(timestamp)) AS minute,
        {METRICS} FROM analytics_events WHERE {EVENT_WINDOW}
        GROUP BY minute ORDER BY minute""")
    # Include the partial first and current minute so the exact rolling window reconciles.
    by_minute = {int(row["minute"]): row for row in minutes}
    first, last = int(window.start.timestamp()) // 60 * 60, int(end.timestamp()) // 60 * 60
    minutes = [by_minute.get(minute, {"minute": minute, "events": 0, "pageviews": 0,
               "unique_users": 0, "sessions": 0}) for minute in range(first, last + 1, 60)]
    breakdowns = {}
    for name in ("geography", "campaigns"):
        dimensions = BREAKDOWNS[name]
        columns = ", ".join(f"{expression} AS {alias}" for alias, expression in dimensions.items())
        groups = ", ".join(dimensions)
        breakdowns[name] = read(f"""SELECT {columns}, {METRICS} FROM analytics_events
            WHERE {EVENT_WINDOW} GROUP BY {groups}
            ORDER BY unique_users DESC, events DESC, {groups} LIMIT 100""")
    return RealtimeResponse(start=window.start, end=end, environment=scope.environment,
                            totals=totals, minutes=minutes, **breakdowns)


def breakdown_endpoint(name: str):
    dimensions = BREAKDOWNS[name]
    columns = ", ".join(f"{expression} AS {alias}" for alias, expression in dimensions.items())
    groups = ", ".join(dimensions)
    page_filter = " AND type = 'page'" if name == "pages" else ""

    def endpoint(
        window: Annotated[Window, Query()],
        limit: int = Query(100, ge=1, le=1000),
        offset: int = Query(0, ge=0, le=100000),
        scope: Scope = Depends(authorized_scope),
        store: ClickHouse = Depends(analytics_store),
    ):
        return execute(
            store,
            scope,
            window,
            f"""SELECT {columns}, {METRICS} FROM analytics_events
            WHERE {EVENT_WINDOW}{page_filter} GROUP BY {groups}
            ORDER BY events DESC, {groups} LIMIT {{page_limit:UInt32}} OFFSET {{page_offset:UInt32}}""",
            page_limit=limit,
            page_offset=offset,
        )

    endpoint.__name__ = name
    return endpoint


for name in BREAKDOWNS:
    router.add_api_route("/" + name, breakdown_endpoint(name), response_model=AnalyticsResponse)


@router.get("/sessions", response_model=AnalyticsResponse)
def sessions(
    window: Annotated[Window, Query()],
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0, le=100000),
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    return execute(
        store,
        scope,
        window,
        f"""SELECT session_id, first_event_at, last_event_at, duration_msec, events,
        pageviews, engagement_time_msec, landing_page, person_id, country_code, device_type, timezone
        FROM sessions WHERE {TENANT} AND first_event_at >= {{start:DateTime64(3, 'UTC')}}
        AND first_event_at < {{end:DateTime64(3, 'UTC')}}
        AND session_id IN (SELECT session_id FROM analytics_events WHERE {EVENT_WINDOW})
        ORDER BY first_event_at DESC, session_id LIMIT {{page_limit:UInt32}} OFFSET {{page_offset:UInt32}}""",
        page_limit=limit,
        page_offset=offset,
    )


class OverviewResponse(BaseModel):
    start: datetime
    end: datetime
    timezone: str
    environment: Literal["test", "production"]
    current: dict[str, Any]
    previous: dict[str, Any] | None
    previous_start: datetime | None
    previous_end: datetime | None


@router.get("/overview", response_model=OverviewResponse)
def overview(
    window: Annotated[Window, Query()],
    compare: bool = True,
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    # Sessions here describe activity observed inside the event window. Bounce means
    # <=1 pageview and <10s engagement, and excludes events with missing session IDs.
    sql = f"""SELECT e.*, s.bounced_sessions, s.engagement_time_msec,
        if(e.sessions=0, 0, s.bounced_sessions/e.sessions) AS bounce_rate
        FROM (SELECT {METRICS} FROM analytics_events WHERE {EVENT_WINDOW}) e
        CROSS JOIN (
            SELECT countIf(pageviews <= 1 AND engagement < 10000) AS bounced_sessions,
                   coalesce(sum(engagement), 0) AS engagement_time_msec
            FROM (SELECT session_id, countIf(type='page') AS pageviews,
                  sumIf(JSONExtractUInt(properties,'engagement_time_msec'),
                        name='user_engagement') AS engagement
                  FROM analytics_events WHERE {EVENT_WINDOW} AND session_id IS NOT NULL
                  GROUP BY session_id)
        ) s"""
    current = execute(store, scope, window, sql).data[0]
    previous_start = window.start - (window.end - window.start) if compare else None
    previous = None
    if compare:
        prior = window.model_copy(update={"start": previous_start, "end": window.start})
        previous = execute(store, scope, prior, sql).data[0]
    return OverviewResponse(
        start=window.start,
        end=window.end,
        timezone=window.timezone,
        environment=window.environment,
        current=current,
        previous=previous,
        previous_start=previous_start,
        previous_end=window.start if compare else None,
    )


@router.get("/events", response_model=AnalyticsResponse)
def recent_events(
    window: Annotated[Window, Query()],
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=100000),
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    result = execute(
        store,
        scope,
        window,
        f"""SELECT event_id, timestamp, received_at, type, name, session_id,
        JSONExtractString(context, 'page', 'url') AS url, device_type, country_code, properties
        FROM analytics_events WHERE {EVENT_WINDOW}
        ORDER BY timestamp DESC, event_id LIMIT {{page_limit:UInt32}} OFFSET {{page_offset:UInt32}}""",
        page_limit=limit,
        page_offset=offset,
    )

    # Show parameters in the event list without exposing profile email or other
    # sensitive legacy values. Raw stored properties never leave this endpoint.
    import json
    from .identity import safe_properties

    for row in result.data:
        row["properties"] = safe_properties(json.loads(row.get("properties", "{}")))
    return result


@router.get("/event-names", response_model=AnalyticsResponse)
def event_names(
    window: Annotated[Window, Query()],
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0, le=100000),
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    return execute(
        store,
        scope,
        window,
        f"""SELECT type, name, {METRICS} FROM analytics_events WHERE {EVENT_WINDOW}
        GROUP BY type, name ORDER BY events DESC, type, name LIMIT {{page_limit:UInt32}} OFFSET {{page_offset:UInt32}}""",
        page_limit=limit,
        page_offset=offset,
    )


def collection_receipts(
    scope: Scope = Depends(authorized_scope),
    db: Connection = Depends(connection, scope="function"),
):
    return db.execute(
        """SELECT accepted_batches,accepted_events,rejected_batches,
        last_accepted_at,last_rejected_at,last_error_code,
        CASE WHEN last_accepted_at>now()-interval '1 day' THEN recent_event_ids
             ELSE '{}'::uuid[] END AS recent_event_ids
        FROM neksora_ingestion.collection_diagnostics
        WHERE organization_id=%s AND project_id=%s AND environment=%s""",
        (scope.organization_id, scope.project_id, scope.environment),
    ).fetchone()


@router.get("/status")
def collection_status(
    event_id: UUID | None = Query(None),
    receipts=Depends(collection_receipts),
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    now = datetime.now(UTC)
    window = Window(start=now - timedelta(days=90), end=now, environment=scope.environment)
    response = execute(
        store,
        scope,
        window,
        f"""SELECT count() AS processed_events,
        if(count()=0, NULL, formatDateTime(max(timestamp), '%Y-%m-%dT%H:%i:%SZ', 'UTC')) AS last_event_at,
        if(count()=0, NULL, formatDateTime(max(received_at), '%Y-%m-%dT%H:%i:%SZ', 'UTC')) AS last_received_at,
        uniqExactIf(session_id, timestamp >= now64(3)-INTERVAL 5 MINUTE) AS active_sessions,
        countIf(timestamp >= now64(3)-INTERVAL 5 MINUTE) AS events_last_5_minutes
        FROM analytics_events WHERE {EVENT_WINDOW}""",
    )
    result = {
        "checked_at": now,
        "environment": scope.environment,
        "collection_verified": response.data[0]["processed_events"] > 0,
        **response.data[0],
        "collector": {
            key: value for key, value in (receipts or {}).items() if key != "recent_event_ids"
        },
    }
    if event_id:
        processed = execute(
            store,
            scope,
            window,
            f"SELECT count() AS events FROM analytics_events WHERE {TENANT} AND event_id={{event_id:UUID}}",
            event_id=event_id,
        ).data[0]["events"]
        accepted = str(event_id) in {str(id) for id in (receipts or {}).get("recent_event_ids", [])}
        result["event_state"] = (
            "processed" if int(processed) else "accepted" if accepted else "not_found"
        )
        result["event_id"] = str(event_id)
    return result


@router.get("/events/{event_id}")
def event_detail(
    event_id: UUID,
    scope: Scope = Depends(authorized_scope),
    store: ClickHouse = Depends(analytics_store),
):
    from .identity import inspect_event

    rows = store.query(
        f"""SELECT event_id,timestamp,type,name,mode,anonymous_id,user_id,
        customer_id,person_id,session_id,properties,context
        FROM analytics_events WHERE {TENANT} AND event_id={{event_id:UUID}}
        AND timestamp>=now64(3)-INTERVAL 90 DAY LIMIT 1""",
        {"organization_id": scope.organization_id, "project_id": scope.project_id,
         "environment": scope.environment, "event_id": event_id},
    )
    if not rows:
        raise HTTPException(404, "Event not found")
    return inspect_event(rows[0])


@router.get("/people/{customer_id}")
def customer_profile(
    customer_id: UUID,
    scope: Scope = Depends(authorized_scope),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    # This is a read: check the role under the existing shared tenant lock.
    # Upgrading it to a write lock would deadlock concurrent profile readers.
    if authorize(db, scope.organization_id, user) not in ("owner", "admin"):
        raise HTTPException(403, "Admin or owner role required")
    args = (scope.organization_id, scope.project_id, scope.environment, customer_id)
    row = db.execute(
        """SELECT c.customer_id,c.user_id,c.last_seen_at,
        CASE WHEN p.allow_identified AND p.allow_user_email
                  AND c.email_timestamp>=now()-interval '90 days' THEN c.email END AS email
        FROM neksora_identity.customer_profiles c
        JOIN neksora_ingestion.projects p ON p.id=c.project_id AND p.organization_id=c.organization_id
        WHERE c.organization_id=%s AND c.project_id=%s AND c.environment=%s AND c.customer_id=%s
        AND c.last_seen_at>=now()-interval '90 days'
        AND NOT EXISTS(SELECT 1 FROM neksora_lifecycle.tombstones t
          WHERE t.organization_id=c.organization_id AND t.project_id=c.project_id AND t.environment=c.environment
          AND (t.subject_hash=encode(sha256(convert_to('project','UTF8') || decode('00','hex') || convert_to('*','UTF8')),'hex')
            OR t.subject_hash=encode(sha256(convert_to('user','UTF8') || decode('00','hex') || convert_to(c.user_id,'UTF8')),'hex')
            OR t.subject_hash IN (SELECT encode(sha256(convert_to('visitor','UTF8') || decode('00','hex') || convert_to(b.anonymous_id::text,'UTF8')),'hex')
               FROM neksora_identity.visitor_bindings b WHERE b.organization_id=c.organization_id
               AND b.project_id=c.project_id AND b.environment=c.environment AND b.user_id=c.user_id)))""",
        args,
    ).fetchone()
    if not row:
        raise HTTPException(404, "Customer profile not found")
    return {**row, "email_semantics": "current_profile_email",
            "system_properties": {"$customer_id": row["customer_id"], "$user_id": row["user_id"],
                                  **({"$email": row["email"]} if row["email"] is not None else {})}}

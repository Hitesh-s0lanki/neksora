"""Project user directory, derived from retained, resolved analytics identities."""

import hashlib
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection

from .access import authorize
from .analytics import (
    EVENT_WINDOW, Scope, Window, analytics_store, authorized_scope,
    customer_profile, execute,
)
from .auth import current_user
from .db import connection
from .identity import inspect_event

router = APIRouter(
    prefix="/v1/organizations/{organization_id}/projects/{project_id}/analytics/users",
    tags=["analytics"],
)


def visibility(db, scope):
    # Honor suppression immediately, including while physical event deletion is pending.
    hashes = [row["subject_hash"] for row in db.execute(
        "SELECT subject_hash FROM neksora_lifecycle.tombstones "
        "WHERE organization_id=%s AND project_id=%s AND environment=%s",
        (scope.organization_id, scope.project_id, scope.environment),
    ).fetchall()]
    if hashlib.sha256(b"project\0*").hexdigest() in hashes:
        return " AND 0", {"suppressed": hashes}
    predicate = " AND person_id IS NOT NULL AND person_id!=''"
    for expression, kind in (("ifNull(resolved_user_id,'')", "user"),
                             ("user_id", "user"), ("anonymous_id", "visitor")):
        predicate += (
            f" AND lower(hex(SHA256(concat('{kind}',char(0),{expression}))))"
            " NOT IN {suppressed:Array(String)}"
        )
    return predicate, {"suppressed": hashes}


SUMMARY = """person_id, any(customer_id) AS customer_id,
    if(startsWith(person_id,'user:'),substring(person_id,6),'') AS user_id,
    min(timestamp) AS first_seen_at, max(timestamp) AS last_seen_at,
    count() AS events, countIf(type='page') AS pageviews,
    uniqExact(session_id) AS sessions,
    argMax(country_code,timestamp) AS country_code,
    argMax(device_type,timestamp) AS device_type,
    argMax(browser,timestamp) AS browser"""


@router.get("")
def users(
    window: Annotated[Window, Query()],
    search: str = Query("", max_length=256),
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0, le=100000),
    scope: Scope = Depends(authorized_scope),
    store=Depends(analytics_store),
    db: Connection = Depends(connection, scope="function"),
):
    predicate, params = visibility(db, scope)
    predicate += " AND timestamp>=now64(3)-INTERVAL 90 DAY"
    predicate += " AND positionCaseInsensitive(person_id,{search:String})>0"
    result = execute(
        store, scope, window,
        f"""SELECT {SUMMARY},count() OVER () AS total_users
        FROM analytics_events WHERE {EVENT_WINDOW}{predicate}
        GROUP BY person_id ORDER BY last_seen_at DESC,person_id ASC
        LIMIT {{limit:UInt32}} OFFSET {{offset:UInt32}}""",
        **params, search=search, limit=limit, offset=offset,
    )
    total = int(result.data[0]["total_users"]) if result.data else 0
    if offset and not result.data:
        total = int(execute(
            store, scope, window,
            f"SELECT uniqExact(person_id) AS total_users FROM analytics_events "
            f"WHERE {EVENT_WINDOW}{predicate}",
            **params, search=search,
        ).data[0]["total_users"])
    return {**result.model_dump(), "total": total, "limit": limit, "offset": offset,
            "data": [{key: value for key, value in row.items() if key != "total_users"}
                     for row in result.data]}


@router.get("/detail")
def user_detail(
    person_id: str = Query(min_length=1, max_length=264),
    scope: Scope = Depends(authorized_scope),
    store=Depends(analytics_store),
    db: Connection = Depends(connection, scope="function"),
    user: str = Depends(current_user),
):
    if not person_id.startswith(("user:", "visitor:")):
        raise HTTPException(422, "Use a resolved user or visitor identity")
    now = datetime.now(UTC)
    window = Window(start=now - timedelta(days=90), end=now, environment=scope.environment)
    predicate, params = visibility(db, scope)
    predicate += " AND person_id={person_id:String}"
    params["person_id"] = person_id
    summary = execute(
        store, scope, window,
        f"SELECT {SUMMARY} FROM analytics_events WHERE {EVENT_WINDOW}{predicate} GROUP BY person_id",
        **params,
    ).data
    if not summary:
        raise HTTPException(404, "User not found")
    event_columns = """event_id,timestamp,type,name,mode,anonymous_id,user_id,
        customer_id,person_id,session_id,properties,context"""
    events = execute(
        store, scope, window,
        f"""SELECT {event_columns} FROM analytics_events WHERE {EVENT_WINDOW}{predicate}
        ORDER BY timestamp DESC,event_id DESC LIMIT 25""", **params,
    ).data
    identifies = execute(
        store, scope, window,
        f"""SELECT {event_columns} FROM analytics_events WHERE {EVENT_WINDOW}{predicate}
        AND type='identify' ORDER BY timestamp DESC,event_id DESC LIMIT 1""", **params,
    ).data
    profile = None
    if summary[0].get("customer_id") and authorize(db, scope.organization_id, user) in ("owner", "admin"):
        try:
            profile = customer_profile(UUID(str(summary[0]["customer_id"])), scope, user, db)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
    return {
        "user": summary[0], "profile": profile,
        "latest_identify": inspect_event(identifies[0]) if identifies else None,
        "events": [inspect_event(event) for event in events],
    }

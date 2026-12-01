import logging
import time
import hashlib
import secrets
from contextlib import asynccontextmanager
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, HTTPException, Query, Response, Request
from fastapi.responses import JSONResponse
from psycopg import Connection, Error
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from .access import owned_project
from .analytics import analytics_store, router as analytics_router
from .marketing.router import router as marketing_router
from .marketing.scheduler import backend_scheduler
from .people import router as people_router
from .operations import router as operations_router
from .auth import current_user
from .config import get_settings
from .db import connection
from .schemas import KeyCreate, ProjectWrite


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    with ConnectionPool(
        settings.database_url,
        min_size=1,
        max_size=settings.pool_size,
        timeout=5,
        max_waiting=100,
        kwargs={"row_factory": dict_row, "options": "-c statement_timeout=5000"},
        open=False,
    ) as pool:
        app.state.pool = pool
        async with backend_scheduler(settings) as scheduler:
            app.state.marketing_scheduler = scheduler
            yield


app = FastAPI(title="neksora backend API", version="0.1.0", lifespan=lifespan)
app.include_router(marketing_router)


@app.exception_handler(UniqueViolation)
def conflict_handler(request, exc):
    return JSONResponse(status_code=409, content={"detail": "Resource already exists"})


@app.exception_handler(Error)
@app.exception_handler(PoolTimeout)
def database_handler(request, exc):
    return JSONResponse(status_code=503, content={"detail": "Database unavailable"})


@app.middleware("http")
async def private_responses(request, call_next):
    started = time.monotonic()
    response = await call_next(request)
    route = getattr(request.scope.get("route"), "path", "unmatched")
    logging.getLogger("uvicorn.error").info(
        "request method=%s route=%s status=%d duration_ms=%.1f",
        request.method,
        route,
        response.status_code,
        (time.monotonic() - started) * 1000,
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/healthz")
def health():
    return {"status": "ok"}


@app.get("/readyz")
def ready(
    request: Request,
    db: Connection = Depends(connection, scope="function"),
    settings=Depends(get_settings),
    store=Depends(analytics_store),
):
    db.execute("SELECT id FROM neksora_lifecycle.jobs LIMIT 0")
    db.execute("SELECT project_id FROM neksora_ingestion.collection_diagnostics LIMIT 0")
    db.execute("SELECT id FROM neksora_backend.audit_records LIMIT 0")
    db.execute("SELECT id FROM neksora_backend.marketing_reports LIMIT 0")
    db.execute("SELECT project_id FROM neksora_backend.marketing_settings LIMIT 0")
    db.execute("SELECT customer_id FROM neksora_identity.customer_profiles LIMIT 0")
    db.execute("SELECT allow_user_email FROM neksora_ingestion.projects LIMIT 0")
    if settings.clickhouse_url:
        store.query(
            "SELECT session_id FROM analytics_events WHERE 0 AND customer_id IS NULL UNION ALL "
            "SELECT session_id FROM sessions WHERE 0",
            {},
        )
    scheduler = getattr(request.app.state, "marketing_scheduler", None)
    return {
        "status": "ready",
        "analytics": "ready" if settings.clickhouse_url else "disabled",
        "marketing": scheduler.snapshot() if scheduler else {"status": "not_started"},
    }


@app.get("/v1/me")
def me(user: str = Depends(current_user)):
    return {"user_id": user}


@app.get("/v1/projects")
def projects(
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    return db.execute(
        """SELECT * FROM neksora_ingestion.projects WHERE owner_user_id=%s
        ORDER BY created_at, id LIMIT %s OFFSET %s""",
        (user, limit, offset),
    ).fetchall()


@app.post("/v1/projects", status_code=201)
def create_project(
    body: ProjectWrite,
    request: Request,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    row = db.execute(
        """INSERT INTO neksora_ingestion.projects
        (id,owner_user_id,name,environment,allowed_origins,allow_identified,allow_user_email,events_per_minute,enabled)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (
            uuid4(),
            user,
            body.name,
            body.environment,
            body.allowed_origins,
            body.allow_identified,
            body.allow_user_email,
            body.events_per_minute,
            body.enabled,
        ),
    ).fetchone()
    request.state.audit_project_id = row["id"]
    return row


@app.get("/v1/projects/{project_id}")
def get_project(
    project_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    return owned_project(db, project_id, user)


@app.put("/v1/projects/{project_id}")
def update_project(
    project_id: UUID,
    body: ProjectWrite,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    owned_project(db, project_id, user)
    return db.execute(
        """UPDATE neksora_ingestion.projects SET name=%s,environment=%s,allowed_origins=%s,
        allow_identified=%s,allow_user_email=%s,events_per_minute=%s,enabled=%s
        WHERE id=%s AND owner_user_id=%s RETURNING *""",
        (
            body.name,
            body.environment,
            body.allowed_origins,
            body.allow_identified,
            body.allow_user_email,
            body.events_per_minute,
            body.enabled,
            project_id,
            user,
        ),
    ).fetchone()


KEY_COLUMNS = "id,project_id,name,prefix,created_by,created_at,revoked_at"


@app.get("/v1/projects/{project_id}/keys")
def keys(
    project_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    owned_project(db, project_id, user)
    return db.execute(
        f"SELECT {KEY_COLUMNS} FROM neksora_ingestion.collection_keys WHERE project_id=%s ORDER BY created_at,id LIMIT 1000",
        (project_id,),
    ).fetchall()


def issue_key(db, project_id, name, user):
    raw = "pk_" + secrets.token_hex(32)
    row = db.execute(
        f"""INSERT INTO neksora_ingestion.collection_keys
        (key_hash,project_id,name,prefix,created_by) VALUES(%s,%s,%s,%s,%s)
        RETURNING {KEY_COLUMNS}""",
        (hashlib.sha256(raw.encode()).digest(), project_id, name, raw[:11], user),
    ).fetchone()
    return {**row, "key": raw}


@app.post("/v1/projects/{project_id}/keys", status_code=201)
def create_key(
    project_id: UUID,
    body: KeyCreate,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    owned_project(db, project_id, user)
    return issue_key(db, project_id, body.name, user)


def revoke(db, project_id, key_id):
    row = db.execute(
        """UPDATE neksora_ingestion.collection_keys SET revoked_at=now()
        WHERE project_id=%s AND id=%s AND revoked_at IS NULL RETURNING name""",
        (project_id, key_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Active key not found")
    return row


@app.delete("/v1/projects/{project_id}/keys/{key_id}", status_code=204)
def revoke_key(
    project_id: UUID,
    key_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    owned_project(db, project_id, user)
    revoke(db, project_id, key_id)
    return Response(status_code=204)


@app.post("/v1/projects/{project_id}/keys/{key_id}/rotate", status_code=201)
def rotate_key(
    project_id: UUID,
    key_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    owned_project(db, project_id, user)
    old = revoke(db, project_id, key_id)
    return issue_key(db, project_id, old["name"], user)


app.include_router(analytics_router)
app.include_router(people_router)

app.include_router(operations_router)

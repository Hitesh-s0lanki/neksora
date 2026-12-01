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

from .access import authorize, project
from .analytics import analytics_store, router as analytics_router
from .marketing.router import router as marketing_router
from .marketing.scheduler import backend_scheduler
from .people import router as people_router
from .operations import router as operations_router
from .team import clerk_directory, router as team_router
from .auth import current_user
from .config import get_settings
from .db import connection
from .schemas import KeyCreate, MembershipWrite, OrganizationCreate, ProjectWrite, RoleUpdate
from .clerk_orgs import app_role, pages, require_legacy_memberships, sync_user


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
    db.execute("SELECT user_id FROM neksora_backend.memberships LIMIT 0")
    db.execute("SELECT clerk_organization_id FROM neksora_ingestion.organizations LIMIT 0")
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


@app.get("/v1/organizations")
def organizations(
    user: str = Depends(current_user), db: Connection = Depends(connection, scope="function"),
    directory=Depends(clerk_directory),
):
    sync_user(db, directory, user)
    return db.execute(
        """SELECT o.*, m.role FROM neksora_ingestion.organizations o
        JOIN neksora_backend.memberships m ON m.organization_id=o.id
        WHERE m.user_id=%s ORDER BY o.created_at, o.id LIMIT 1000""",
        (user,),
    ).fetchall()


@app.post("/v1/organizations", status_code=201)
def create_organization(
    body: OrganizationCreate,
    request: Request,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    org = db.execute(
        "INSERT INTO neksora_ingestion.organizations(id,name) VALUES(%s,%s) RETURNING *",
        (uuid4(), body.name),
    ).fetchone()
    db.execute(
        "INSERT INTO neksora_backend.memberships(organization_id,user_id,role) VALUES(%s,%s,'owner')",
        (org["id"], user),
    )
    request.state.audit_organization_id = org["id"]
    return {**org, "role": "owner"}


@app.post("/v1/organizations/{organization_id}/clerk")
def connect_clerk_organization(
    organization_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
    directory=Depends(clerk_directory),
):
    role = authorize(db, organization_id, user, write=True)
    org = db.execute(
        "SELECT name,clerk_organization_id FROM neksora_ingestion.organizations WHERE id=%s",
        (organization_id,),
    ).fetchone()
    if org["clerk_organization_id"]:
        return {"clerk_organization_id": org["clerk_organization_id"]}
    if role != "owner":
        raise HTTPException(403, "A workspace owner must enable member management first")
    # A stable slug makes retrying a partially completed migration safe.
    slug = f"neksora-{organization_id}"
    remote = directory.request("GET", f"/organizations/{slug}", missing_ok=True)
    if remote is None:
        remote = directory.request("POST", "/organizations", json={
            "name": org["name"], "slug": slug, "created_by": user,
            "private_metadata": {"neksora_workspace_id": str(organization_id)},
        })
    if remote.get("private_metadata", {}).get("neksora_workspace_id") != str(organization_id):
        raise HTTPException(409, "Clerk organization is already linked elsewhere")
    clerk_id = remote["id"]
    existing = {r["public_user_data"]["user_id"] for r in pages(
        directory, f"/organizations/{clerk_id}/memberships",
    )}
    members = db.execute(
        "SELECT user_id,role FROM neksora_backend.memberships WHERE organization_id=%s",
        (organization_id,),
    ).fetchall()
    for member in members:
        if member["user_id"] not in existing:
            directory.request("POST", f"/organizations/{clerk_id}/memberships", json={
                "user_id": member["user_id"],
                "role": "org:admin" if member["role"] in ("owner", "admin") else "org:member",
            })
    db.execute(
        "UPDATE neksora_ingestion.organizations SET clerk_organization_id=%s WHERE id=%s",
        (clerk_id, organization_id),
    )
    # Legacy signup invitations are not organization invitations; do not let them grant access.
    db.execute(
        "UPDATE neksora_backend.invitations SET state='revoked' WHERE organization_id=%s AND state='pending'",
        (organization_id,),
    )
    return {"clerk_organization_id": clerk_id}


@app.get("/v1/organizations/{organization_id}/memberships")
def memberships(
    organization_id: UUID,
    directory=Depends(clerk_directory),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user)
    org = db.execute(
        "SELECT clerk_organization_id FROM neksora_ingestion.organizations WHERE id=%s",
        (organization_id,),
    ).fetchone()
    if org["clerk_organization_id"]:
        owners = {r["user_id"] for r in db.execute(
            "SELECT user_id FROM neksora_backend.memberships WHERE organization_id=%s AND role='owner'",
            (organization_id,),
        ).fetchall()}
        return [{
            "user_id": row["public_user_data"]["user_id"],
            "role": app_role(row["role"], "owner" if row["public_user_data"]["user_id"] in owners else None),
            "name": " ".join(filter(None, [row["public_user_data"].get("first_name"), row["public_user_data"].get("last_name")])),
            "email": row["public_user_data"].get("identifier"),
        } for row in pages(directory, f"/organizations/{org['clerk_organization_id']}/memberships")]
    rows = db.execute(
        """SELECT * FROM neksora_backend.memberships WHERE organization_id=%s
        ORDER BY created_at, user_id LIMIT 1000""",
        (organization_id,),
    ).fetchall()

    try:
        profiles = directory.profiles([row["user_id"] for row in rows])
    except HTTPException:
        profiles = {}
    return [{**row, **profiles.get(row["user_id"], {})} for row in rows]


def guard_member_change(db, organization_id, actor_role, target_role, new_role=None):
    if actor_role != "owner" and (
        target_role in ("owner", "admin") or new_role in ("owner", "admin")
    ):
        raise HTTPException(403, "Only owners can manage admins and owners")
    if target_role == "owner" and new_role != "owner":
        count = db.execute(
            "SELECT count(*) AS n FROM neksora_backend.memberships WHERE organization_id=%s AND role='owner'",
            (organization_id,),
        ).fetchone()["n"]
        if count <= 1:
            raise HTTPException(409, "The last owner cannot be removed or demoted")


@app.post("/v1/organizations/{organization_id}/memberships", status_code=201)
def add_member(
    organization_id: UUID,
    body: MembershipWrite,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    role = authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    guard_member_change(db, organization_id, role, None, body.role)
    return db.execute(
        """INSERT INTO neksora_backend.memberships(organization_id,user_id,role)
        VALUES(%s,%s,%s) RETURNING *""",
        (organization_id, body.user_id, body.role),
    ).fetchone()


@app.patch("/v1/organizations/{organization_id}/memberships/{user_id}")
def update_member(
    organization_id: UUID,
    user_id: str,
    body: RoleUpdate,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    role = authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    target = db.execute(
        "SELECT role FROM neksora_backend.memberships WHERE organization_id=%s AND user_id=%s",
        (organization_id, user_id),
    ).fetchone()
    if not target:
        raise HTTPException(404, "Membership not found")
    guard_member_change(db, organization_id, role, target["role"], body.role)
    return db.execute(
        "UPDATE neksora_backend.memberships SET role=%s WHERE organization_id=%s AND user_id=%s RETURNING *",
        (body.role, organization_id, user_id),
    ).fetchone()


@app.delete("/v1/organizations/{organization_id}/memberships/{user_id}", status_code=204)
def remove_member(
    organization_id: UUID,
    user_id: str,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    role = authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    target = db.execute(
        "SELECT role FROM neksora_backend.memberships WHERE organization_id=%s AND user_id=%s",
        (organization_id, user_id),
    ).fetchone()
    if not target:
        raise HTTPException(404, "Membership not found")
    guard_member_change(db, organization_id, role, target["role"])
    db.execute(
        "DELETE FROM neksora_backend.memberships WHERE organization_id=%s AND user_id=%s",
        (organization_id, user_id),
    )
    return Response(status_code=204)


@app.get("/v1/organizations/{organization_id}/projects")
def projects(
    organization_id: UUID,
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user)
    return db.execute(
        """SELECT * FROM neksora_ingestion.projects WHERE organization_id=%s
        ORDER BY created_at, id LIMIT %s OFFSET %s""",
        (organization_id, limit, offset),
    ).fetchall()


@app.post("/v1/organizations/{organization_id}/projects", status_code=201)
def create_project(
    organization_id: UUID,
    body: ProjectWrite,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    return db.execute(
        """INSERT INTO neksora_ingestion.projects
        (id,organization_id,name,environment,allowed_origins,allow_identified,allow_user_email,events_per_minute,enabled)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (
            uuid4(),
            organization_id,
            body.name,
            body.environment,
            body.allowed_origins,
            body.allow_identified,
            body.allow_user_email,
            body.events_per_minute,
            body.enabled,
        ),
    ).fetchone()


@app.get("/v1/organizations/{organization_id}/projects/{project_id}")
def get_project(
    organization_id: UUID,
    project_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user)
    return project(db, organization_id, project_id)


@app.put("/v1/organizations/{organization_id}/projects/{project_id}")
def update_project(
    organization_id: UUID,
    project_id: UUID,
    body: ProjectWrite,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
    return db.execute(
        """UPDATE neksora_ingestion.projects SET name=%s,environment=%s,allowed_origins=%s,
        allow_identified=%s,allow_user_email=%s,events_per_minute=%s,enabled=%s
        WHERE id=%s AND organization_id=%s RETURNING *""",
        (
            body.name,
            body.environment,
            body.allowed_origins,
            body.allow_identified,
            body.allow_user_email,
            body.events_per_minute,
            body.enabled,
            project_id,
            organization_id,
        ),
    ).fetchone()


KEY_COLUMNS = "id,project_id,name,prefix,created_by,created_at,revoked_at"


@app.get("/v1/organizations/{organization_id}/projects/{project_id}/keys")
def keys(
    organization_id: UUID,
    project_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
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


@app.post("/v1/organizations/{organization_id}/projects/{project_id}/keys", status_code=201)
def create_key(
    organization_id: UUID,
    project_id: UUID,
    body: KeyCreate,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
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


@app.delete(
    "/v1/organizations/{organization_id}/projects/{project_id}/keys/{key_id}", status_code=204
)
def revoke_key(
    organization_id: UUID,
    project_id: UUID,
    key_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
    revoke(db, project_id, key_id)
    return Response(status_code=204)


@app.post(
    "/v1/organizations/{organization_id}/projects/{project_id}/keys/{key_id}/rotate",
    status_code=201,
)
def rotate_key(
    organization_id: UUID,
    project_id: UUID,
    key_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
    old = revoke(db, project_id, key_id)
    return issue_key(db, project_id, old["name"], user)


app.include_router(analytics_router)
app.include_router(people_router)

app.include_router(operations_router)

app.include_router(team_router)

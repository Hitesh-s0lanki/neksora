"""Dashboard access to the worker's durable, suppression-aware privacy job queue."""

import hashlib
import os
import stat
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from psycopg import Connection
from pydantic import Field, model_validator

from .access import authorize, project
from .auth import current_user
from .config import Settings, get_settings
from .db import connection
from .schemas import Input

router = APIRouter(prefix="/v1/organizations/{organization_id}", tags=["operations"])
JOB_COLUMNS = "id,organization_id,project_id,environment,kind,state,subject_kind,attempts,created_at,completed_at,expires_at"


def project_lock(db, organization_id, project_id, environment):
    # Identical to the Go worker's Scope.lock(): SHA256, first signed big-endian int64.
    key = f"{organization_id}:{project_id}:{environment}"
    lock = int.from_bytes(hashlib.sha256(key.encode()).digest()[:8], "big", signed=True)
    db.execute("SELECT pg_advisory_xact_lock(%s)", (lock,))


class JobCreate(Input):
    kind: Literal["delete", "export"]
    subject_kind: Literal["project", "user", "visitor"]
    subject_value: str = Field(default="", max_length=256)
    confirm_project_id: UUID | None = None

    @model_validator(mode="after")
    def valid_subject(self):
        if self.subject_kind == "project":
            self.subject_value = "*"
        elif not self.subject_value or len(self.subject_value.encode()) > 256:
            raise ValueError("Subject ID is required, at most 256 bytes")
        if self.subject_kind == "visitor":
            self.subject_value = str(UUID(self.subject_value))
        return self


@router.post("/projects/{project_id}/jobs", status_code=202)
def create_job(
    organization_id: UUID,
    project_id: UUID,
    body: JobCreate,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    role = authorize(db, organization_id, user, write=True)
    row = project(db, organization_id, project_id)
    # A permanent project suppression marker cannot be undone by enabling collection.
    if body.kind == "delete" and body.subject_kind == "project":
        if role != "owner":
            raise HTTPException(403, "Only owners can delete all project data")
        if body.confirm_project_id != project_id:
            raise HTTPException(422, "Confirm the project ID to permanently suppress project data")
    project_lock(db, organization_id, project_id, row["environment"])
    value = body.subject_value
    if body.kind == "delete":
        # Invalidate saved aggregates and in-flight leases before suppression.
        # A running generation cannot reinsert a deleted report with its old token.
        db.execute(
            "DELETE FROM neksora_backend.marketing_reports "
            "WHERE organization_id=%s AND project_id=%s AND environment=%s",
            (organization_id, project_id, row["environment"]),
        )
        digest = hashlib.sha256(f"{body.subject_kind}\0{value}".encode()).hexdigest()
        db.execute(
            """INSERT INTO neksora_lifecycle.tombstones
            (organization_id,project_id,environment,subject_hash) VALUES (%s,%s,%s,%s)
            ON CONFLICT DO NOTHING""",
            (organization_id, project_id, row["environment"], digest),
        )
        if body.subject_kind != "user":
            value = ""
    return db.execute(
        f"""INSERT INTO neksora_lifecycle.jobs
        (id,organization_id,project_id,environment,kind,subject_kind,subject_value)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING {JOB_COLUMNS}""",
        (
            uuid4(),
            organization_id,
            project_id,
            row["environment"],
            body.kind,
            body.subject_kind,
            value,
        ),
    ).fetchone()


@router.get("/projects/{project_id}/jobs")
def jobs(
    organization_id: UUID,
    project_id: UUID,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0, le=100000),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    row = project(db, organization_id, project_id)
    return db.execute(
        f"""SELECT {JOB_COLUMNS} FROM neksora_lifecycle.jobs
        WHERE organization_id=%s AND project_id=%s AND environment=%s
        ORDER BY created_at DESC,id LIMIT %s OFFSET %s""",
        (organization_id, project_id, row["environment"], limit, offset),
    ).fetchall()


@router.get("/projects/{project_id}/jobs/{job_id}/download")
def download(
    organization_id: UUID,
    project_id: UUID,
    job_id: UUID,
    user: str = Depends(current_user),
    settings: Settings = Depends(get_settings),
    db: Connection = Depends(connection),
):
    authorize(db, organization_id, user, write=True)
    row = project(db, organization_id, project_id)
    project_lock(db, organization_id, project_id, row["environment"])
    job = db.execute(
        """SELECT *, expires_at > now() AS valid FROM neksora_lifecycle.jobs
        WHERE organization_id=%s AND project_id=%s AND environment=%s AND id=%s FOR SHARE""",
        (organization_id, project_id, row["environment"], job_id),
    ).fetchone()
    if not job or job["kind"] != "export":
        raise HTTPException(404, "Export not found")
    if job["state"] != "complete" or not job["valid"]:
        raise HTTPException(409, "Export is pending, expired, or invalidated")
    pending_delete = db.execute(
        """SELECT 1 FROM neksora_lifecycle.jobs
        WHERE organization_id=%s AND project_id=%s AND environment=%s
        AND kind='delete' AND state='pending' LIMIT 1""",
        (organization_id, project_id, row["environment"]),
    ).fetchone()
    if pending_delete:
        raise HTTPException(409, "Export is unavailable while deletion is pending")
    # Never accept a persisted arbitrary file path. A job can serve only its UUID artifact.
    expected = f"{job_id}.jsonl"
    if job["artifact"] != expected:
        raise HTTPException(409, "Export artifact is unavailable")
    try:
        fd = os.open(Path(settings.export_dir) / expected, os.O_RDONLY | os.O_NOFOLLOW)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > 512 * 1024 * 1024:
            os.close(fd)
            raise HTTPException(409, "Export artifact is unavailable")
        file = os.fdopen(fd, "rb")
    except OSError:
        raise HTTPException(503, "Export storage unavailable on this backend") from None

    def chunks():
        # Request-scoped transaction retains the worker's project lock through streaming.
        with file:
            while chunk := file.read(65536):
                yield chunk

    return StreamingResponse(
        chunks(),
        media_type="application/x-ndjson",
        headers={"Content-Disposition": f'attachment; filename="{expected}"'},
    )


@router.get("/audit-records")
def audit_records(
    organization_id: UUID,
    limit: int = Query(50, ge=1, le=100),
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    return db.execute(
        """SELECT id,actor_user_id,action,resource_path,created_at
        FROM neksora_backend.audit_records WHERE organization_id=%s
        ORDER BY created_at DESC,id LIMIT %s""",
        (organization_id, limit),
    ).fetchall()

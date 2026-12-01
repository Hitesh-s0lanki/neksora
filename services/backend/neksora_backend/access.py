from uuid import UUID

from fastapi import HTTPException
from psycopg import Connection


def owned_project(db: Connection, project_id: UUID, user: str) -> dict:
    # A project is accessible only to its owner; ownership is on the project row.
    row = db.execute(
        "SELECT * FROM neksora_ingestion.projects WHERE id=%s AND owner_user_id=%s",
        (project_id, user),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Project not found")
    return row

from uuid import UUID

from fastapi import HTTPException
from psycopg import Connection


def authorize(db: Connection, organization_id: UUID, user: str, write: bool = False) -> str:
    # Lock the tenant first to serialize membership changes with authorized writes,
    # including concurrent demotions/removals of the last owner.
    org = db.execute(
        "SELECT id,clerk_organization_id FROM neksora_ingestion.organizations WHERE id=%s "
        + ("FOR UPDATE" if write else "FOR SHARE"),
        (organization_id,),
    ).fetchone()
    membership = (
        db.execute(
            "SELECT role FROM neksora_backend.memberships WHERE organization_id=%s AND user_id=%s",
            (organization_id, user),
        ).fetchone()
        if org
        else None
    )
    if org and org["clerk_organization_id"]:
        from .team import ClerkDirectory
        from .config import get_settings
        from .clerk_orgs import membership_role

        role = membership_role(
            ClerkDirectory(get_settings()), org["clerk_organization_id"], user,
            membership["role"] if membership else None,
        )
        membership = {"role": role}
    if not membership:
        raise HTTPException(404, "Organization not found")
    if write and membership["role"] not in ("owner", "admin"):
        raise HTTPException(403, "Admin or owner role required")
    return membership["role"]


def project(db: Connection, organization_id: UUID, project_id: UUID):
    row = db.execute(
        "SELECT * FROM neksora_ingestion.projects WHERE organization_id=%s AND id=%s",
        (organization_id, project_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Project not found")
    return row

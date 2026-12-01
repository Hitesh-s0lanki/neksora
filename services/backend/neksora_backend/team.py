"""Email invitations are app permissions; Clerk only verifies identities and sends mail."""

from typing import Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg import Connection
from pydantic import Field, field_validator

from .clerk_orgs import require_legacy_memberships
from .access import authorize
from .auth import current_user
from .config import Settings, get_settings
from .db import connection
from .schemas import Input

router = APIRouter(tags=["team"])


class ClerkDirectory:
    def __init__(self, settings: Settings):
        self.settings = settings

    def request(self, method, path, *, missing_ok=False, **kwargs):
        if not self.settings.clerk_secret_key:
            raise HTTPException(503, "Clerk directory is not configured")
        try:
            response = httpx.request(
                method,
                "https://api.clerk.com/v1" + path,
                headers={"Authorization": f"Bearer {self.settings.clerk_secret_key}"},
                timeout=5,
                follow_redirects=False,
                **kwargs,
            )
            if missing_ok and response.status_code == 404:
                return None
            response.raise_for_status()
            return response.json() if response.content else None
        except (httpx.HTTPError, ValueError):
            raise HTTPException(503, "Clerk directory unavailable") from None

    def emails(self, user):
        data = self.request("GET", f"/users/{user}")
        return [
            e["email_address"].lower()
            for e in data.get("email_addresses", [])
            if e.get("verification", {}).get("status") == "verified"
        ]

    def profiles(self, users):
        if not self.settings.clerk_secret_key or not users:
            return {}
        profiles = {}
        for start in range(0, len(users), 100):
            data = self.request(
                "GET",
                "/users",
                params=[("user_id", user) for user in users[start : start + 100]]
                + [("limit", "100")],
            )
            for row in data:
                primary = next(
                    (
                        email["email_address"]
                        for email in row.get("email_addresses", [])
                        if email["id"] == row.get("primary_email_address_id")
                    ),
                    None,
                )
                profiles[row["id"]] = {
                    "name": " ".join(filter(None, [row.get("first_name"), row.get("last_name")]))
                    or None,
                    "email": primary,
                }
        return profiles

    def send_invitation(self, email):
        # Application invitations don't assign an application role. PostgreSQL does.
        return self.request(
            "POST",
            "/invitations",
            json={
                "email_address": email,
                "ignore_existing": True,
                "notify": True,
                "expires_in_days": 7,
                "redirect_url": self.settings.authorized_parties[0].rstrip("/") + "/app",
            },
        )["id"]


def clerk_directory(settings: Settings = Depends(get_settings)):
    return ClerkDirectory(settings)


class InvitationCreate(Input):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    role: Literal["admin", "member"] = "member"

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        return value.lower()


@router.post("/v1/organizations/{organization_id}/invitations", status_code=201)
def invite(
    organization_id: UUID,
    body: InvitationCreate,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
    directory=Depends(clerk_directory),
):
    role = authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    if body.role == "admin" and role != "owner":
        raise HTTPException(403, "Only owners can invite admins")
    db.execute(
        "UPDATE neksora_backend.invitations SET state='revoked' WHERE organization_id=%s AND state='pending' AND expires_at<=now()",
        (organization_id,),
    )
    row = db.execute(
        """INSERT INTO neksora_backend.invitations
        (id,organization_id,email,role,created_by) VALUES (%s,%s,%s,%s,%s)
        RETURNING id,email,role,state,created_at,expires_at""",
        (uuid4(), organization_id, body.email, body.role, user),
    ).fetchone()
    clerk_id = directory.send_invitation(body.email)
    db.execute(
        "UPDATE neksora_backend.invitations SET clerk_invitation_id=%s WHERE id=%s",
        (clerk_id, row["id"]),
    )
    return row


@router.get("/v1/organizations/{organization_id}/invitations")
def organization_invitations(
    organization_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    return db.execute(
        """SELECT id,email,role,state,created_at,expires_at FROM neksora_backend.invitations
        WHERE organization_id=%s AND state='pending' AND expires_at>now() ORDER BY created_at DESC LIMIT 100""",
        (organization_id,),
    ).fetchall()


@router.delete("/v1/organizations/{organization_id}/invitations/{invitation_id}", status_code=204)
def revoke_invitation(
    organization_id: UUID,
    invitation_id: UUID,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    role = authorize(db, organization_id, user, write=True)
    require_legacy_memberships(db, organization_id)
    row = db.execute(
        "SELECT role FROM neksora_backend.invitations WHERE organization_id=%s AND id=%s AND state='pending'",
        (organization_id, invitation_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Invitation not found")
    if row["role"] == "admin" and role != "owner":
        raise HTTPException(403, "Only owners can revoke admin invitations")
    db.execute(
        "UPDATE neksora_backend.invitations SET state='revoked' WHERE id=%s", (invitation_id,)
    )


@router.get("/v1/invitations")
def incoming_invitations(
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
    directory=Depends(clerk_directory),
):
    if not directory.settings.clerk_secret_key:
        return []
    emails = directory.emails(user)
    return db.execute(
        """SELECT i.id,i.organization_id,o.name AS organization_name,i.role,i.expires_at
        FROM neksora_backend.invitations i JOIN neksora_ingestion.organizations o ON o.id=i.organization_id
        WHERE o.clerk_organization_id IS NULL AND i.email=ANY(%s) AND i.state='pending' AND i.expires_at>now() ORDER BY i.created_at LIMIT 100""",
        (emails,),
    ).fetchall()


@router.post("/v1/invitations/{invitation_id}/accept")
def accept_invitation(
    invitation_id: UUID,
    request: Request,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
    directory=Depends(clerk_directory),
):
    emails = directory.emails(user)
    # Take the organization lock before the invitation row, like all member changes.
    invite = db.execute(
        "SELECT organization_id FROM neksora_backend.invitations WHERE id=%s AND email=ANY(%s)",
        (invitation_id, emails),
    ).fetchone()
    if not invite:
        raise HTTPException(404, "Invitation not found")
    org = invite["organization_id"]
    db.execute("SELECT id FROM neksora_ingestion.organizations WHERE id=%s FOR UPDATE", (org,))
    require_legacy_memberships(db, org)
    row = db.execute(
        "SELECT role FROM neksora_backend.invitations WHERE id=%s AND state='pending' AND expires_at>now() FOR UPDATE",
        (invitation_id,),
    ).fetchone()
    if not row:
        raise HTTPException(409, "Invitation is expired or no longer pending")
    # Accepting a stale invite must never demote or elevate an existing member.
    db.execute(
        "INSERT INTO neksora_backend.memberships(organization_id,user_id,role) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
        (org, user, row["role"]),
    )
    db.execute(
        "UPDATE neksora_backend.invitations SET state='accepted',accepted_by=%s WHERE id=%s",
        (user, invitation_id),
    )
    request.state.audit_organization_id = org
    return {"organization_id": org, "status": "accepted"}

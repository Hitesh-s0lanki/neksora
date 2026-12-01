"""Bridge stable analytics tenant IDs to Clerk's organization memberships."""

from fastapi import HTTPException


def app_role(clerk_role, previous=None):
    if clerk_role == "org:admin":
        return "owner" if previous == "owner" else "admin"
    # Custom roles have read access until explicitly mapped to application permissions.
    return "member"


def pages(directory, path, **params):
    offset = 0
    while True:
        result = directory.request("GET", path, params={**params, "limit": 100, "offset": offset})
        rows = result["data"]
        yield from rows
        offset += len(rows)
        if not rows or offset >= result["total_count"]:
            break


def membership_role(directory, clerk_org, user, previous=None):
    rows = list(pages(directory, f"/organizations/{clerk_org}/memberships", user_id=user))
    row = next((r for r in rows if r["public_user_data"]["user_id"] == user), None)
    if row is None:
        raise HTTPException(404, "Organization not found")
    return app_role(row["role"], previous)


def sync_user(db, directory, user):
    """Discover accepted Clerk invitations and refresh cached roles, including removals."""
    organizations = db.execute(
        """SELECT o.id,o.clerk_organization_id,m.role FROM neksora_ingestion.organizations o
        LEFT JOIN neksora_backend.memberships m ON m.organization_id=o.id AND m.user_id=%s
        WHERE o.clerk_organization_id IS NOT NULL""", (user,),
    ).fetchall()
    if not organizations:
        return
    memberships = list(pages(directory, f"/users/{user}/organization_memberships"))
    roles = {m["organization"]["id"]: m["role"] for m in memberships}
    for org in organizations:
        clerk_role = roles.get(org["clerk_organization_id"])
        if clerk_role is None:
            db.execute(
                "DELETE FROM neksora_backend.memberships WHERE organization_id=%s AND user_id=%s",
                (org["id"], user),
            )
        else:
            db.execute(
                """INSERT INTO neksora_backend.memberships(organization_id,user_id,role)
                VALUES (%s,%s,%s) ON CONFLICT (organization_id,user_id)
                DO UPDATE SET role=EXCLUDED.role""",
                (org["id"], user, app_role(clerk_role, org["role"])),
            )


def require_legacy_memberships(db, organization_id):
    org = db.execute(
        "SELECT clerk_organization_id FROM neksora_ingestion.organizations WHERE id=%s",
        (organization_id,),
    ).fetchone()
    if org and org["clerk_organization_id"]:
        raise HTTPException(409, "Manage this workspace's members and invitations through Clerk")

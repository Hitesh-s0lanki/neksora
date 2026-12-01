from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from neksora_backend.auth import current_user
from neksora_backend.clerk_orgs import app_role, pages
from neksora_backend.main import app
from neksora_backend.team import clerk_directory


class Directory:
    settings = SimpleNamespace(clerk_secret_key="test-only")

    def __init__(self):
        self.org = None
        self.members = {}
        self.fail = False

    def request(self, method, path, **kwargs):
        if self.fail:
            raise HTTPException(503, "Clerk directory unavailable")
        if path == "/organizations" and method == "POST":
            body = kwargs["json"]
            self.org = {"id": "org_fixture", "private_metadata": body["private_metadata"]}
            self.members[body["created_by"]] = "org:admin"
            return self.org
        if path.startswith("/organizations/neksora-"):
            return self.org
        if path.endswith("/memberships"):
            if method == "POST":
                self.members[kwargs["json"]["user_id"]] = kwargs["json"]["role"]
                return {}
            users = self.members
            target = kwargs.get("params", {}).get("user_id")
            data = [{"role": role, "public_user_data": {"user_id": user, "identifier": user + "@example.com"}}
                    for user, role in users.items() if not target or target == user]
            return {"data": data, "total_count": len(data)}
        if path.startswith("/users/") and path.endswith("/organization_memberships"):
            user = path.split("/")[2]
            data = ([{"organization": {"id": "org_fixture"}, "role": self.members[user]}]
                    if user in self.members else [])
            return {"data": data, "total_count": len(data)}
        raise AssertionError((method, path))


@pytest.fixture
def clerk(client, monkeypatch):
    directory = Directory()
    app.dependency_overrides[clerk_directory] = lambda: directory
    # authorize() reads live membership even outside team endpoints.
    monkeypatch.setattr("neksora_backend.team.ClerkDirectory", lambda settings: directory)
    monkeypatch.setattr("neksora_backend.config.get_settings", lambda: directory.settings)
    return directory


def test_clerk_link_preserves_members_and_blocks_legacy_writes(client, organization, clerk):
    path = f"/v1/organizations/{organization}"
    assert client.post(path + "/memberships", json={"user_id": "user_reader"}).status_code == 201
    result = client.post(path + "/clerk")
    assert result.status_code == 200, result.text
    assert clerk.members == {"user_owner": "org:admin", "user_reader": "org:member"}
    assert client.post(path + "/clerk").json() == result.json()
    assert client.patch(path + "/memberships/user_reader", json={"role": "admin"}).status_code == 409
    assert client.delete(path + "/memberships/user_reader").status_code == 409
    assert client.post(path + "/invitations", json={"email": "new@example.com"}).status_code == 409
    rows = client.get(path + "/memberships").json()
    assert {r["role"] for r in rows} == {"owner", "member"}


def test_clerk_acceptance_role_changes_and_revocation_control_project_access(client, organization, project_path, clerk):
    assert client.post(f"/v1/organizations/{organization}/clerk").status_code == 200
    # Clerk accepts an invitation; no local application membership exists yet.
    clerk.members["user_invited"] = "org:member"
    app.dependency_overrides[current_user] = lambda: "user_invited"
    result = client.get("/v1/organizations").json()
    assert result[0]["id"] == organization
    assert result[0]["role"] == "member"
    assert client.get(project_path).status_code == 200
    assert client.post(project_path + "/keys", json={}).status_code == 403
    clerk.members["user_invited"] = "org:admin"
    assert client.post(project_path + "/keys", json={}).status_code == 201
    del clerk.members["user_invited"]
    # Cached local membership cannot authorize after removal in Clerk.
    assert client.get(project_path).status_code == 404
    assert client.get("/v1/organizations").json() == []


def test_clerk_unavailable_fails_closed(client, organization, project_path, clerk):
    path = f"/v1/organizations/{organization}/clerk"
    assert client.post(path).status_code == 200
    clerk.fail = True
    assert client.get(project_path).status_code == 503
    assert client.get("/v1/organizations").status_code == 503


def test_member_cannot_migrate_workspace(client, organization, clerk):
    path = f"/v1/organizations/{organization}"
    assert client.post(path + "/memberships", json={"user_id": "user_reader"}).status_code == 201
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.post(path + "/clerk").status_code == 403
    assert clerk.org is None


def test_link_retry_recovers_after_remote_creation(client, organization, clerk, monkeypatch):
    path = f"/v1/organizations/{organization}"
    assert client.post(path + "/memberships", json={"user_id": "user_reader"}).status_code == 201
    original = clerk.request
    failed = False

    def request(method, endpoint, **kwargs):
        nonlocal failed
        if method == "POST" and endpoint.endswith("/memberships") and not failed:
            failed = True
            raise HTTPException(503, "Temporary Clerk failure")
        return original(method, endpoint, **kwargs)

    monkeypatch.setattr(clerk, "request", request)
    assert client.post(path + "/clerk").status_code == 503
    assert clerk.org is not None
    result = client.post(path + "/clerk")
    assert result.status_code == 200, result.text
    assert result.json()["clerk_organization_id"] == clerk.org["id"]
    assert clerk.members["user_reader"] == "org:member"


def test_role_mapping_and_pagination():
    assert app_role("org:admin", "owner") == "owner"
    assert app_role("org:member", "owner") == "member"
    assert app_role("org:custom") == "member"
    calls = []

    class Paginated:
        def request(self, method, path, params):
            calls.append(params["offset"])
            return {"data": list(range(params["offset"], min(101, params["offset"] + 100))), "total_count": 101}

    assert list(pages(Paginated(), "/members")) == list(range(101))
    assert calls == [0, 100]

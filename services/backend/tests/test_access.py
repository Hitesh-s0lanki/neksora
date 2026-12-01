import hashlib
from concurrent.futures import ThreadPoolExecutor

from neksora_backend.auth import current_user
from neksora_backend.main import app


def identity(user):
    app.dependency_overrides[current_user] = lambda: user


def test_tenant_isolation_and_live_revocation(client, organization, project_path):
    identity("user_outsider")
    assert client.get("/v1/organizations").json() == []
    assert client.get(project_path).status_code == 404
    assert client.post(project_path + "/keys", json={}).status_code == 404
    identity("user_owner")
    path = f"/v1/organizations/{organization}/memberships"
    assert client.post(path, json={"user_id": "user_reader"}).status_code == 201
    identity("user_reader")
    assert client.get(project_path).status_code == 200
    assert (
        client.put(
            project_path, json={"name": "Changed", "allowed_origins": ["https://example.com"]}
        ).status_code
        == 403
    )
    assert client.get(project_path + "/keys").status_code == 403
    identity("user_owner")
    assert client.delete(path + "/user_reader").status_code == 204
    identity("user_reader")
    assert client.get(project_path).status_code == 404


def test_project_id_cannot_escape_tenant(client, organization, project_path):
    other = client.post("/v1/organizations", json={"name": "Other"}).json()["id"]
    wrong_path = project_path.replace(organization, other)
    assert client.get(wrong_path).status_code == 404
    assert client.post(wrong_path + "/keys", json={}).status_code == 404
    assert client.get(project_path).status_code == 200


def test_role_escalation_and_last_owner(client, organization):
    path = f"/v1/organizations/{organization}/memberships"
    assert client.patch(path + "/user_owner", json={"role": "member"}).status_code == 409
    assert client.delete(path + "/user_owner").status_code == 409
    assert client.post(path, json={"user_id": "user_admin", "role": "admin"}).status_code == 201
    identity("user_admin")
    assert client.post(path, json={"user_id": "user_attack", "role": "owner"}).status_code == 403
    assert client.patch(path + "/user_admin", json={"role": "owner"}).status_code == 403
    assert client.delete(path + "/user_owner").status_code == 403
    assert client.post(path, json={"user_id": "user_member", "role": "member"}).status_code == 201
    assert client.delete(path + "/user_member").status_code == 204


def test_concurrent_owner_removals_leave_one_owner(client, organization):
    path = f"/v1/organizations/{organization}/memberships"
    assert client.post(path, json={"user_id": "user_second", "role": "owner"}).status_code == 201
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(
            executor.map(
                lambda target: client.delete(path + "/" + target), ["user_owner", "user_second"]
            )
        )
    statuses = sorted(r.status_code for r in responses)
    assert statuses in ([204, 409], [204, 404])
    # One request may remove the acting user, making the next request unauthorized.
    identity("user_second" if responses[0].status_code == 204 else "user_owner")
    assert len(client.get(path).json()) == 1


def test_keys_are_hashed_rotated_and_collector_compatible(client, project_path, pool):
    result = client.post(project_path + "/keys", json={"name": "Website"})
    assert result.status_code == 201
    key = result.json()
    assert key["key"].startswith("pk_") and len(key["key"]) == 67
    assert "key_hash" not in key
    assert "key" not in client.get(project_path + "/keys").json()[0]
    digest = hashlib.sha256(key["key"].encode()).digest()
    with pool.connection() as db:
        # Same predicate used by Go ingestion's Postgres.Resolve.
        row = db.execute(
            """SELECT p.id FROM neksora_ingestion.collection_keys k
            JOIN neksora_ingestion.projects p ON p.id=k.project_id
            WHERE k.key_hash=%s AND k.revoked_at IS NULL AND p.enabled""",
            (digest,),
        ).fetchone()
        assert str(row["id"]) == project_path.rsplit("/", 1)[1]
    rotated = client.post(project_path + f"/keys/{key['id']}/rotate")
    assert rotated.status_code == 201
    assert rotated.json()["key"] != key["key"]
    with pool.connection() as db:
        assert (
            db.execute(
                "SELECT revoked_at FROM neksora_ingestion.collection_keys WHERE key_hash=%s",
                (digest,),
            ).fetchone()["revoked_at"]
            is not None
        )
    assert client.post(project_path + f"/keys/{key['id']}/rotate").status_code == 404
    assert client.delete(project_path + f"/keys/{rotated.json()['id']}").status_code == 204


def test_settings_validation_and_duplicates(client, organization, project_path):
    for origin in [
        "https://example.com/",
        "https://user:pass@example.com",
        "*",
        "https://example.com/a",
        "https://example.com:bad",
    ]:
        assert (
            client.put(project_path, json={"name": "Web", "allowed_origins": [origin]}).status_code
            == 422
        )
    body = {
        "name": "Web",
        "allowed_origins": ["https://new.example.com"],
        "enabled": False,
        "events_per_minute": 12,
        "allow_identified": True,
    }
    assert client.put(project_path, json=body).json()["enabled"] is False
    assert client.get(project_path).json()["events_per_minute"] == 12
    assert client.post(f"/v1/organizations/{organization}/projects", json=body).status_code == 409
    body["organization_id"] = organization
    assert client.put(project_path, json=body).status_code == 422


def test_cross_project_key_revoke_rejected(client, organization, project_path):
    key = client.post(project_path + "/keys", json={}).json()
    other = client.post(
        f"/v1/organizations/{organization}/projects",
        json={"name": "Other", "allowed_origins": ["https://other.example.com"]},
    ).json()
    assert (
        client.delete(
            f"/v1/organizations/{organization}/projects/{other['id']}/keys/{key['id']}"
        ).status_code
        == 404
    )
    assert client.get(project_path + "/keys").json()[0]["revoked_at"] is None


def test_rotation_failure_rolls_back_old_key_revocation(client, project_path, monkeypatch):
    from neksora_backend import main

    key = client.post(project_path + "/keys", json={}).json()

    def fail(*args):
        from psycopg import OperationalError

        raise OperationalError("Simulated insert failure")

    monkeypatch.setattr(main, "issue_key", fail)
    assert client.post(project_path + f"/keys/{key['id']}/rotate").status_code == 503
    assert client.get(project_path + "/keys").json()[0]["revoked_at"] is None

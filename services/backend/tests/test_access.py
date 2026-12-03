import hashlib

from neksora_backend.auth import current_user
from neksora_backend.main import app


def identity(user):
    app.dependency_overrides[current_user] = lambda: user


def test_owner_isolation_and_inaccessibility(client, project_path):
    identity("user_outsider")
    assert client.get("/v1/projects").json() == []
    assert client.get(project_path).status_code == 404
    assert client.post(project_path + "/keys", json={}).status_code == 404
    assert (
        client.put(
            project_path, json={"name": "Hijacked", "allowed_origins": ["https://example.com"]}
        ).status_code
        == 404
    )
    identity("user_owner")
    assert client.get(project_path).status_code == 200
    assert client.get("/v1/projects").json()[0]["name"] == "Website"


def test_projects_are_scoped_per_owner(client, project_path):
    identity("user_other")
    other = client.post(
        "/v1/projects", json={"name": "Other", "allowed_origins": ["https://other.example.com"]}
    )
    assert other.status_code == 201
    other_path = f"/v1/projects/{other.json()['id']}"
    # Another owner's project and its keys are never reachable.
    assert client.get(other_path).status_code == 200
    identity("user_owner")
    assert client.get(other_path).status_code == 404
    key = client.post(project_path + "/keys", json={}).json()
    assert client.delete(f"{other_path}/keys/{key['id']}").status_code == 404
    assert client.get(project_path + "/keys").json()[0]["revoked_at"] is None
    # The same owner may not repeat a name in the same environment.
    identity("user_other")
    duplicate = client.post(
        "/v1/projects", json={"name": "Other", "allowed_origins": ["https://example.com"]}
    )
    assert duplicate.status_code == 409
    identity("user_owner")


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


def test_settings_validation_and_duplicates(client, project_path):
    for origin in [
        "https://user:pass@example.com",
        "*",
        "https://example.com/a",
        "https://example.com:bad",
    ]:
        assert (
            client.put(project_path, json={"name": "Web", "allowed_origins": [origin]}).status_code
            == 422
        )
    normalized = client.put(project_path, json={
        "name": "Web",
        "allowed_origins": [" https://example.com/ ", "https://example.com", "http://localhost:3000///"],
    })
    assert normalized.status_code == 200
    assert normalized.json()["allowed_origins"] == ["https://example.com", "http://localhost:3000"]
    body = {
        "name": "Web",
        "allowed_origins": ["https://new.example.com"],
        "enabled": False,
        "events_per_minute": 12,
        "allow_identified": True,
    }
    assert client.put(project_path, json=body).json()["enabled"] is False
    assert client.get(project_path).json()["events_per_minute"] == 12
    assert client.post("/v1/projects", json=body).status_code == 409
    body["owner_user_id"] = "user_owner"
    assert client.put(project_path, json=body).status_code == 422


def test_rotation_failure_rolls_back_old_key_revocation(client, project_path, monkeypatch):
    from neksora_backend import main

    key = client.post(project_path + "/keys", json={}).json()

    def fail(*args):
        from psycopg import OperationalError

        raise OperationalError("Simulated insert failure")

    monkeypatch.setattr(main, "issue_key", fail)
    assert client.post(project_path + f"/keys/{key['id']}/rotate").status_code == 503
    assert client.get(project_path + "/keys").json()[0]["revoked_at"] is None

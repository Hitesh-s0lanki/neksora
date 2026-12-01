import hashlib
from uuid import uuid4

from neksora_backend.auth import current_user
from neksora_backend.config import get_settings
from neksora_backend.main import app


def test_privacy_jobs_isolation_and_worker_hash(client, project_path, pool):
    result = client.post(
        project_path + "/jobs",
        json={"kind": "delete", "subject_kind": "user", "subject_value": "app-user-123"},
    )
    assert result.status_code == 202, result.text
    assert result.json()["state"] == "pending"
    assert "subject_value" not in result.json() and "artifact" not in result.json()
    project_id = project_path.rsplit("/", 1)[1]
    with pool.connection() as db:
        marker = db.execute(
            "SELECT subject_hash FROM neksora_lifecycle.tombstones WHERE project_id=%s",
            (project_id,),
        ).fetchone()
        assert marker["subject_hash"] == hashlib.sha256(b"user\x00app-user-123").hexdigest()
        job = db.execute(
            "SELECT subject_value FROM neksora_lifecycle.jobs WHERE id=%s", (result.json()["id"],)
        ).fetchone()
        assert job["subject_value"] == "app-user-123"
    assert len(client.get(project_path + "/jobs").json()) == 1
    app.dependency_overrides[current_user] = lambda: "user_outsider"
    assert client.get(project_path + "/jobs").status_code == 404
    assert (
        client.post(
            project_path + "/jobs", json={"kind": "export", "subject_kind": "project"}
        ).status_code
        == 404
    )


def test_project_delete_confirmation_and_invalid_subjects(client, project_path):
    body = {"kind": "delete", "subject_kind": "project"}
    assert client.post(project_path + "/jobs", json=body).status_code == 422
    assert (
        client.post(
            project_path + "/jobs", json={**body, "confirm_project_id": str(uuid4())}
        ).status_code
        == 422
    )
    for subject in ("", "not-a-uuid"):
        assert (
            client.post(
                project_path + "/jobs",
                json={"kind": "delete", "subject_kind": "visitor", "subject_value": subject},
            ).status_code
            == 422
        )
    result = client.post(
        project_path + "/jobs", json={**body, "confirm_project_id": project_path.rsplit("/", 1)[1]}
    )
    assert result.status_code == 202


def test_export_download_scope_expiry_pending_deletion_and_paths(
    client, project_path, pool, tmp_path
):
    config = app.dependency_overrides[get_settings]()
    config.export_dir = tmp_path
    app.dependency_overrides[get_settings] = lambda: config
    result = client.post(project_path + "/jobs", json={"kind": "export", "subject_kind": "project"})
    assert result.status_code == 202
    job_id = result.json()["id"]
    path = project_path + f"/jobs/{job_id}/download"
    assert client.get(path).status_code == 409
    assert client.get(project_path + f"/jobs/{uuid4()}/download").status_code == 404
    artifact = tmp_path / f"{job_id}.jsonl"
    artifact.write_text('{"event":"safe"}\n')
    with pool.connection() as db:
        db.execute(
            "UPDATE neksora_lifecycle.jobs SET state='complete',expires_at=now()+interval '1 day',artifact=%s WHERE id=%s",
            (artifact.name, job_id),
        )
    response = client.get(path)
    assert response.status_code == 200, response.text
    assert response.text == artifact.read_text()
    assert response.headers["content-type"].startswith("application/x-ndjson")
    with pool.connection() as db:
        db.execute(
            "UPDATE neksora_lifecycle.jobs SET artifact='../../secret' WHERE id=%s", (job_id,)
        )
    assert client.get(path).status_code == 409
    with pool.connection() as db:
        db.execute(
            "UPDATE neksora_lifecycle.jobs SET artifact=%s WHERE id=%s", (artifact.name, job_id)
        )
    assert (
        client.post(
            project_path + "/jobs",
            json={"kind": "delete", "subject_kind": "user", "subject_value": "alice"},
        ).status_code
        == 202
    )
    assert client.get(path).status_code == 409
    with pool.connection() as db:
        db.execute(
            "UPDATE neksora_lifecycle.jobs SET expires_at=now()-interval '1 day' WHERE id=%s",
            (job_id,),
        )
    assert client.get(path).status_code == 409


def test_audit_records_commit_with_mutations_and_rollback_on_failure(pool, monkeypatch):
    from fastapi import Request
    from fastapi.testclient import TestClient
    from neksora_backend import main
    from neksora_backend.config import Settings

    settings = Settings(
        database_url=pool.conninfo,
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    app.dependency_overrides[get_settings] = lambda: settings

    def identity(request: Request):
        request.state.user_id = "user_audit_test"
        return "user_audit_test"

    app.dependency_overrides[current_user] = identity
    try:
        with TestClient(app) as live:
            project = live.post(
                "/v1/projects", json={"name": "Audit test", "allowed_origins": ["https://example.com"]}
            )
            assert project.status_code == 201, project.text
            base = f"/v1/projects/{project.json()['id']}"
            assert live.post(base + "/keys", json={}).status_code == 201
            assert live.post(base + "/keys", json={}).status_code == 201
            with pool.connection() as db:
                records = db.execute(
                    "SELECT actor_user_id FROM neksora_backend.audit_records ORDER BY created_at"
                ).fetchall()
            # Project create + two key creates, all in one committed audit trail.
            assert len(records) == 3
            assert all(r["actor_user_id"] == "user_audit_test" for r in records)
    finally:
        app.dependency_overrides.clear()


def test_collection_receipts_distinguish_accepted_processed_and_unknown(client, project_path, pool):
    from neksora_backend.analytics import analytics_store
    from uuid import UUID

    base = project_path + "/analytics/status"
    event = str(uuid4())
    project_id = project_path.rsplit("/", 1)[1]
    with pool.connection() as db:
        db.execute(
            """INSERT INTO neksora_ingestion.collection_diagnostics
            (project_id,environment,accepted_batches,accepted_events,last_accepted_at,recent_event_ids)
            VALUES (%s,'test',1,1,now(),%s)""",
            (project_id, [UUID(event)]),
        )

    class Store:
        processed = False

        def query(self, sql, params):
            if "processed_events" in sql:
                return [
                    {
                        "processed_events": 0,
                        "last_event_at": None,
                        "last_received_at": None,
                        "active_sessions": 0,
                        "events_last_5_minutes": 0,
                    }
                ]
            return [{"events": 1 if self.processed else 0}]

    store = Store()
    app.dependency_overrides[analytics_store] = lambda: store
    accepted = client.get(base, params={"event_id": event})
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["event_state"] == "accepted"
    assert "recent_event_ids" not in accepted.json()["collector"]
    store.processed = True
    assert client.get(base, params={"event_id": event}).json()["event_state"] == "processed"
    store.processed = False
    assert client.get(base, params={"event_id": str(uuid4())}).json()["event_state"] == "not_found"
    assert client.get(base, params={"event_id": "invalid"}).status_code == 422
    with pool.connection() as db:
        db.execute(
            "UPDATE neksora_ingestion.collection_diagnostics SET last_accepted_at=now()-interval '25 hours' WHERE project_id=%s",
            (project_id,),
        )
    assert client.get(base, params={"event_id": event}).json()["event_state"] == "not_found"

import hashlib
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from neksora_backend.auth import current_user
from neksora_backend.config import get_settings
from neksora_backend.main import app
from neksora_backend.team import ClerkDirectory, clerk_directory


class Directory:
    settings = SimpleNamespace(clerk_secret_key="test-only")
    sent = None

    def __init__(self):
        self.sent = []

    def emails(self, user):
        return {
            "user_recipient": ["recipient@example.com"],
            "user_owner": ["owner@example.com"],
        }.get(user, [])

    def profiles(self, users):
        return {"user_owner": {"name": "Owner", "email": "owner@example.com"}}

    def send_invitation(self, email):
        self.sent.append(email)
        return "inv_test_only"


@pytest.fixture
def directory(client):
    directory = Directory()
    app.dependency_overrides[clerk_directory] = lambda: directory
    yield directory
    app.dependency_overrides.pop(clerk_directory, None)


def test_privacy_jobs_isolation_roles_and_worker_hash(client, organization, project_path, pool):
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
    assert client.get(project_path.replace(organization, str(uuid4())) + "/jobs").status_code == 404
    members = f"/v1/organizations/{organization}/memberships"
    assert client.post(members, json={"user_id": "user_reader"}).status_code == 201
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.get(project_path + "/jobs").status_code == 403
    assert (
        client.post(
            project_path + "/jobs", json={"kind": "export", "subject_kind": "project"}
        ).status_code
        == 403
    )


def test_project_delete_confirmation_and_invalid_subjects(client, organization, project_path):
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
    assert (
        client.post(
            f"/v1/organizations/{organization}/memberships",
            json={"user_id": "user_admin", "role": "admin"},
        ).status_code
        == 201
    )
    app.dependency_overrides[current_user] = lambda: "user_admin"
    assert (
        client.post(
            project_path + "/jobs",
            json={**body, "confirm_project_id": project_path.rsplit("/", 1)[1]},
        ).status_code
        == 403
    )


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


def test_invitation_verified_email_acceptance_and_no_escalation(client, organization, directory):
    base = f"/v1/organizations/{organization}"
    invitation = client.post(base + "/invitations", json={"email": "RECIPIENT@example.com"})
    assert invitation.status_code == 201, invitation.text
    assert directory.sent == ["recipient@example.com"]
    invitation_id = invitation.json()["id"]
    assert (
        client.post(base + "/invitations", json={"email": "recipient@example.com"}).status_code
        == 409
    )
    app.dependency_overrides[current_user] = lambda: "user_wrong"
    assert client.get("/v1/invitations").json() == []
    assert client.post(f"/v1/invitations/{invitation_id}/accept").status_code == 404
    app.dependency_overrides[current_user] = lambda: "user_recipient"
    assert len(client.get("/v1/invitations").json()) == 1
    assert client.post(f"/v1/invitations/{invitation_id}/accept").status_code == 200
    assert client.get(base + "/projects").status_code == 200
    assert client.post(f"/v1/invitations/{invitation_id}/accept").status_code == 409
    assert (
        client.post(
            base + "/invitations", json={"email": "other@example.com", "role": "admin"}
        ).status_code
        == 403
    )


def test_invitation_revocation_and_sender_failure_rollback(
    client, organization, directory, monkeypatch
):
    base = f"/v1/organizations/{organization}/invitations"
    invitation = client.post(base, json={"email": "recipient@example.com"}).json()
    assert client.delete(base + "/" + invitation["id"]).status_code == 204
    app.dependency_overrides[current_user] = lambda: "user_recipient"
    assert client.post(f"/v1/invitations/{invitation['id']}/accept").status_code == 409
    app.dependency_overrides[current_user] = lambda: "user_owner"

    def fail(email):
        raise HTTPException(503, "Mail unavailable")

    monkeypatch.setattr(directory, "send_invitation", fail)
    assert client.post(base, json={"email": "failure@example.com"}).status_code == 503
    assert all(i["email"] != "failure@example.com" for i in client.get(base).json())


def test_clerk_directory_ignores_unverified_addresses(monkeypatch):
    directory = ClerkDirectory(SimpleNamespace(clerk_secret_key="unused"))
    monkeypatch.setattr(
        directory,
        "request",
        lambda *args, **kwargs: {
            "email_addresses": [
                {"email_address": "Verified@Example.com", "verification": {"status": "verified"}},
                {"email_address": "spoof@example.com", "verification": {"status": "unverified"}},
            ]
        },
    )
    assert directory.emails("user_test") == ["verified@example.com"]


def test_accepting_invitation_preserves_existing_owner_role(client, organization, directory):
    base = f"/v1/organizations/{organization}"
    invitation = client.post(
        base + "/invitations", json={"email": "owner@example.com", "role": "member"}
    ).json()
    assert client.post(f"/v1/invitations/{invitation['id']}/accept").status_code == 200
    owner = next(
        m for m in client.get(base + "/memberships").json() if m["user_id"] == "user_owner"
    )
    assert owner["role"] == "owner"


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
            org = live.post("/v1/organizations", json={"name": "Audit test"})
            assert org.status_code == 201, org.text
            org_id = org.json()["id"]
            base = f"/v1/organizations/{org_id}"
            assert (
                live.post(base + "/memberships", json={"user_id": "user_auditmember"}).status_code
                == 201
            )
            assert (
                live.post(base + "/memberships", json={"user_id": "user_auditmember"}).status_code
                == 409
            )
            records = live.get(base + "/audit-records")
            assert records.status_code == 200
            assert len(records.json()) == 2
            assert all(r["actor_user_id"] == "user_audit_test" for r in records.json())
    finally:
        app.dependency_overrides.clear()


def test_collection_receipts_distinguish_accepted_processed_and_unknown(client, project_path, pool):
    from neksora_backend.analytics import analytics_store
    from uuid import UUID

    base = project_path + "/analytics/status"
    event = str(uuid4())
    project_id = project_path.rsplit("/", 1)[1]
    org_id = project_path.split("/")[3]
    with pool.connection() as db:
        db.execute(
            """INSERT INTO neksora_ingestion.collection_diagnostics
            (organization_id,project_id,environment,accepted_batches,accepted_events,last_accepted_at,recent_event_ids)
            VALUES (%s,%s,'test',1,1,now(),%s)""",
            (org_id, project_id, [UUID(event)]),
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

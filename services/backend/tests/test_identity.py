import hashlib
import json
from uuid import UUID, uuid4

from neksora_backend.identity import inspect_event
from neksora_backend.analytics import analytics_store
from neksora_backend.auth import current_user
from neksora_backend.main import app


def test_event_projection_uses_canonical_identity_and_redacts_email():
    event_id, customer, session = str(uuid4()), str(uuid4()), str(uuid4())
    result = inspect_event({
        "event_id": event_id, "user_id": "account-A", "anonymous_id": str(uuid4()),
        "customer_id": customer, "session_id": session,
        "properties": json.dumps({"$session_id": "spoofed", "email": "secret@example.com", "nested": [{"email": "other@example.com"}]}),
        "context": json.dumps({"page": {"url": "https://example.com/cart"}, "timezone_offset_minutes": 0}),
    })
    assert result["system_properties"]["$session_id"] == session
    assert result["system_properties"]["$customer_id"] == customer
    assert result["system_properties"]["$user_id"] == "account-A"
    assert result["system_properties"]["$timezone_offset_minutes"] == 0
    assert result["system_properties"]["$pathname"] == "/cart"
    assert "$email" not in result["system_properties"]
    assert "secret@example.com" not in json.dumps(result)
    assert "other@example.com" not in json.dumps(result)


def test_anonymous_projection_does_not_invent_a_person():
    result = inspect_event({"event_id": str(uuid4()), "properties": "{}", "context": "{}"})
    assert result["system_properties"]["$is_identified"] is False
    assert "distinct_id" not in result["system_properties"]
    assert "$device_id" not in result["system_properties"]


def test_profile_access_policy_retention_and_suppression(client, pool, project_path):
    parts = project_path.split("/")
    org, project = parts[3], parts[5]
    customer = uuid4()
    with pool.connection() as db:
        db.execute("UPDATE neksora_ingestion.projects SET allow_identified=true,allow_user_email=true WHERE id=%s", (project,))
        db.execute("""INSERT INTO neksora_identity.customer_profiles
        (organization_id,project_id,environment,user_id,customer_id,email,email_timestamp,email_event_id,last_seen_at)
        VALUES(%s,%s,'test','account-A',%s,'synthetic@example.com',now(),%s,now())""", (org, project, customer, uuid4()))
    path = f"{project_path}/analytics/people/{customer}"
    result = client.get(path)
    assert result.status_code == 200, result.text
    assert result.json()["email"] == "synthetic@example.com"
    assert result.json()["email_semantics"] == "current_profile_email"
    with pool.connection() as db:
        db.execute("UPDATE neksora_ingestion.projects SET allow_user_email=false WHERE id=%s", (project,))
    assert client.get(path).json()["email"] is None
    with pool.connection() as db:
        db.execute("INSERT INTO neksora_backend.memberships(organization_id,user_id,role) VALUES(%s,'user_reader','member')", (org,))
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.get(path).status_code == 403
    app.dependency_overrides[current_user] = lambda: "user_outsider"
    assert client.get(path).status_code == 404
    app.dependency_overrides[current_user] = lambda: "user_owner"
    with pool.connection() as db:
        db.execute("""INSERT INTO neksora_lifecycle.tombstones(organization_id,project_id,environment,subject_hash)
        VALUES(%s,%s,'test',%s)""", (org, project, hashlib.sha256(b"user\0account-A").hexdigest()))
    assert client.get(path).status_code == 404


def test_event_inspection_is_scoped_and_email_free(client, project_path):
    event_id = uuid4()

    class Store:
        def query(self, sql, params):
            assert "organization_id = {organization_id:UUID}" in sql
            assert "project_id = {project_id:UUID}" in sql
            assert "environment = {environment:String}" in sql
            assert params["event_id"] == event_id
            assert str(params["project_id"]) == project_path.split("/")[5]
            return [{"event_id": str(event_id), "user_id": "account-A", "properties": '{"email":"hidden@example.com"}', "context": "{}"}]
    app.dependency_overrides[analytics_store] = Store
    try:
        response = client.get(f"{project_path}/analytics/events/{event_id}")
        assert response.status_code == 200, response.text
        assert response.json()["system_properties"]["$user_id"] == "account-A"
        assert "hidden@example.com" not in response.text
        assert client.get(f"{project_path}/analytics/events/not-a-uuid").status_code == 422
    finally:
        app.dependency_overrides.pop(analytics_store, None)

import hashlib
import json
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from neksora_backend import people
from neksora_backend.analytics import Scope, analytics_store, authorized_scope
from neksora_backend.auth import current_user
from neksora_backend.db import connection
from neksora_backend.config import Settings, get_settings
from neksora_backend.main import app


class Database:
    hashes = []

    def execute(self, sql, params):
        self.args = params
        return self

    def fetchall(self):
        return [{"subject_hash": value} for value in self.hashes]


class Store:
    def __init__(self):
        self.calls = []
        self.customer = str(uuid4())
        self.summary = {
            "person_id": "user:account-A", "user_id": "account-A",
            "customer_id": self.customer, "events": 3, "pageviews": 1, "sessions": 2,
            "first_seen_at": "2026-11-28 12:00:00", "last_seen_at": "2026-11-29 12:00:00",
        }

    def query(self, sql, params):
        self.calls.append((sql, params))
        if " AND 0" in sql:
            return []
        if "count() OVER ()" in sql:
            return [{**self.summary, "total_users": 1}]
        if "GROUP BY person_id" in sql:
            return [self.summary]
        return [{
            "event_id": str(uuid4()), "timestamp": "2026-11-29 12:00:00",
            "type": "identify", "name": "identify", "user_id": "account-A",
            "customer_id": self.customer, "session_id": str(uuid4()),
            "properties": json.dumps({"plan": "premium", "email": "hidden@example.com",
                                      "nested": {"token": "private-token"}}),
            "context": json.dumps({"device": {"browser": "Chrome"}}),
        }]


@pytest.fixture
def directory(monkeypatch):
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    store, db = Store(), Database()
    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url="postgresql://localhost/neksora_backend_test",
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    app.dependency_overrides[authorized_scope] = lambda: scope
    app.dependency_overrides[analytics_store] = lambda: store
    app.dependency_overrides[connection] = lambda: db
    app.dependency_overrides[current_user] = lambda: "workspace-member"
    monkeypatch.setattr(people, "authorize", lambda *args: "member")
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/users"
    yield TestClient(app), path, scope, store, db
    for dependency in (authorized_scope, analytics_store, connection, current_user, get_settings):
        app.dependency_overrides.pop(dependency, None)


def test_directory_groups_resolved_users_and_parameterizes_search(directory):
    client, path, scope, store, db = directory
    search = "' OR 1=1 --"
    result = client.get(path, params={"environment": "test", "search": search})
    assert result.status_code == 200, result.text
    assert result.json()["total"] == 1
    assert result.json()["data"][0]["person_id"] == "user:account-A"
    assert "email" not in result.text
    sql, params = store.calls[0]
    assert "GROUP BY person_id" in sql
    assert search not in sql
    assert params["search"] == search
    assert params["organization_id"] == scope.organization_id
    assert params["project_id"] == scope.project_id
    assert params["environment"] == "test"
    assert "person_id IS NOT NULL" in sql
    assert "INTERVAL 90 DAY" in sql
    assert "LIMIT {limit:UInt32} OFFSET {offset:UInt32}" in sql
    assert result.headers["cache-control"] == "no-store"
    assert db.args == (scope.organization_id, scope.project_id, scope.environment)


@pytest.mark.parametrize("params", [
    {"environment": "production"}, {"environment": "test", "limit": 101},
    {"environment": "test", "offset": -1}, {"environment": "test", "search": "a" * 257},
])
def test_directory_rejects_invalid_scope_and_bounds(directory, params):
    client, path, _, store, _ = directory
    assert client.get(path, params=params).status_code == 422
    assert not store.calls


def test_detail_has_actual_parameters_and_redacts_sensitive_properties(directory, monkeypatch):
    client, path, _, _, _ = directory
    monkeypatch.setattr(people, "customer_profile", lambda *args: pytest.fail("Member read profile"))
    result = client.get(path + "/detail", params={"person_id": "user:account-A"})
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["profile"] is None
    assert body["latest_identify"]["properties"]["plan"] == "premium"
    assert body["events"][0]["system_properties"]["$browser"] == "Chrome"
    assert "hidden@example.com" not in result.text
    assert "private-token" not in result.text


def test_historical_user_without_saved_profile_still_has_history(directory, monkeypatch):
    client, path, _, _, _ = directory
    monkeypatch.setattr(people, "authorize", lambda *args: "owner")

    def missing_profile(*args):
        raise HTTPException(404, "Customer profile not found")

    monkeypatch.setattr(people, "customer_profile", missing_profile)
    result = client.get(path + "/detail", params={"person_id": "user:account-A"})
    assert result.status_code == 200
    assert result.json()["profile"] is None
    assert result.json()["events"]


def test_profile_email_is_only_loaded_for_authorized_role(directory, monkeypatch):
    client, path, _, _, _ = directory
    monkeypatch.setattr(people, "authorize", lambda *args: "admin")
    monkeypatch.setattr(people, "customer_profile", lambda *args: {"email": "allowed@example.com"})
    result = client.get(path + "/detail", params={"person_id": "user:account-A"})
    assert result.json()["profile"]["email"] == "allowed@example.com"


def test_pending_deletions_are_suppressed(directory):
    client, path, _, store, db = directory
    db.hashes = [hashlib.sha256(b"visitor\0private-visitor").hexdigest()]
    assert client.get(path, params={"environment": "test"}).status_code == 200
    sql, params = store.calls[-1]
    assert params["suppressed"] == db.hashes
    assert "concat('visitor',char(0),anonymous_id)" in sql
    db.hashes = [hashlib.sha256(b"project\0*").hexdigest()]
    result = client.get(path, params={"environment": "test"})
    assert result.json()["data"] == []
    assert client.get(path + "/detail", params={"person_id": "user:account-A"}).status_code == 404


def test_detail_requires_a_resolvable_identity(directory):
    client, path, _, store, _ = directory
    assert client.get(path + "/detail", params={"person_id": "session:123"}).status_code == 422
    assert not store.calls


def test_directory_keeps_total_when_later_page_becomes_empty(directory, monkeypatch):
    client, path, _, store, _ = directory

    def empty_page(sql, params):
        return [{"total_users": 3}] if "uniqExact(person_id) AS total_users" in sql else []

    monkeypatch.setattr(store, "query", empty_page)
    result = client.get(path, params={"environment": "test", "offset": 25})
    assert result.status_code == 200
    assert result.json()["data"] == []
    assert result.json()["total"] == 3


def test_unauthenticated_directory_never_queries_store(directory):
    client, path, _, store, _ = directory
    app.dependency_overrides.pop(authorized_scope)
    app.dependency_overrides.pop(current_user)
    assert client.get(path, params={"environment": "test"}).status_code == 401
    assert not store.calls

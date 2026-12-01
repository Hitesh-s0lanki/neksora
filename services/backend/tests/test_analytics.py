from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from neksora_backend.analytics import (
    ClickHouse,
    Scope,
    Window,
    analytics_store,
    authorized_scope,
)
from neksora_backend.auth import current_user
from neksora_backend.config import Settings, get_settings
from neksora_backend.main import app

KINDS = [
    "realtime",
    "totals",
    "trends",
    "pages",
    "sources",
    "campaigns",
    "devices",
    "geography",
    "sessions",
    "overview",
    "events",
    "event-names",
]
PARAMS = {"environment": "test", "start": "2026-11-01T00:00:00Z", "end": "2026-11-30T00:00:00Z"}


class RecordingStore:
    def __init__(self):
        self.calls = []

    def query(self, sql, params):
        self.calls.append((sql, params))
        if "bounced_sessions" in sql:
            return [
                {
                    "events": 0,
                    "pageviews": 0,
                    "unique_users": 0,
                    "sessions": 0,
                    "bounce_rate": 0,
                    "bounced_sessions": 0,
                    "engagement_time_msec": 0,
                }
            ]
        if "GROUP BY" not in sql and "FROM analytics_events" in sql:
            return [{"events": 0, "pageviews": 0, "unique_users": 0, "sessions": 0}]
        return []


@pytest.fixture
def store():
    recording = RecordingStore()
    app.dependency_overrides[analytics_store] = lambda: recording
    yield recording
    app.dependency_overrides.pop(analytics_store, None)


@pytest.fixture
def query_client(store):
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    app.dependency_overrides[authorized_scope] = lambda: scope
    yield TestClient(app), scope, store
    app.dependency_overrides.pop(authorized_scope, None)


@pytest.mark.parametrize("kind", KINDS)
def test_queries_are_scoped_bounded_and_no_store(query_client, kind):
    client, scope, store = query_client
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/{kind}"
    result = client.get(path, params=PARAMS)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    sql, params = store.calls[0]
    assert params["organization_id"] == scope.organization_id
    assert params["project_id"] == scope.project_id
    assert params["environment"] == "test"
    assert "organization_id = {organization_id:UUID}" in sql
    assert "project_id = {project_id:UUID}" in sql
    assert "environment = {environment:String}" in sql
    assert "{start:DateTime64" in sql and "{end:DateTime64" in sql
    assert "events_raw" not in sql
    assert str(scope.organization_id) not in sql
    if kind == "totals":
        assert result.json()["data"][0]["unique_users"] == 0
    if kind == "pages":
        assert "type = 'page'" in sql
    if kind == "sessions":
        assert "FROM sessions" in sql and "first_event_at >=" in sql


@pytest.mark.parametrize(
    "params",
    [
        {"environment": "test", "start": "2026-12-01T00:00:00Z", "end": PARAMS["end"]},
        {"environment": "test", "start": "2026-01-01T00:00:00Z", "end": PARAMS["end"]},
        {**PARAMS, "start": "2026-11-01T00:00:00"},
        {**PARAMS, "environment": "production"},
        {**PARAMS, "environment": "test' OR 1=1 --"},
    ],
)
def test_invalid_window_does_not_query(query_client, params):
    client, scope, store = query_client
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/totals"
    assert client.get(path, params=params).status_code == 422
    assert store.calls == []


def test_invalid_pagination_and_interval(query_client):
    client, scope, store = query_client
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics"
    for extra in ({"limit": 1001}, {"limit": 0}, {"offset": -1}, {"offset": 100001}):
        assert client.get(path + "/pages", params={**PARAMS, **extra}).status_code == 422
    assert client.get(path + "/trends", params={**PARAMS, "interval": "SQL"}).status_code == 422
    assert store.calls == []


@pytest.mark.parametrize("kind", KINDS)
def test_analytics_require_authentication(kind, store):
    path = f"/v1/organizations/{uuid4()}/projects/{uuid4()}/analytics/{kind}"
    app.dependency_overrides[get_settings] = lambda: settings()
    try:
        assert TestClient(app).get(path, params=PARAMS).status_code == 401
    finally:
        app.dependency_overrides.pop(get_settings, None)
    assert store.calls == []


@pytest.mark.parametrize("kind", KINDS)
def test_analytics_live_access_control(client, organization, project_path, store, kind):
    path = project_path + "/analytics/" + kind
    members = f"/v1/organizations/{organization}/memberships"
    assert client.post(members, json={"user_id": "user_reader"}).status_code == 201
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.get(path, params=PARAMS).status_code == 200
    store.calls.clear()
    other = str(uuid4())
    assert client.get(path.replace(organization, other), params=PARAMS).status_code == 404
    assert (
        client.get(path.replace(project_path.rsplit("/", 1)[1], other), params=PARAMS).status_code
        == 404
    )
    app.dependency_overrides[current_user] = lambda: "user_owner"
    assert client.delete(members + "/user_reader").status_code == 204
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.get(path, params=PARAMS).status_code == 404
    assert store.calls == []


def settings(**overrides):
    return Settings(
        database_url="postgresql://unused",
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["https://example.com"],
        **overrides,
    )


@pytest.mark.parametrize(
    "url",
    ["http://localhost:8123", "https://user:secret@host", "https://host/?a=1", "https://host/path"],
)
def test_clickhouse_configuration_rejects_unsafe_origins(url):
    with pytest.raises(ValidationError):
        settings(clickhouse_url=url)


def test_clickhouse_transport_parameters_and_failures(monkeypatch):
    requests = []

    def handle(request):
        requests.append(request)
        return httpx.Response(200, json={"data": [{"events": 3}]})

    client_class = httpx.Client
    monkeypatch.setattr(
        httpx, "Client", lambda **kw: client_class(**kw, transport=httpx.MockTransport(handle))
    )
    config = settings(clickhouse_url="https://clickhouse.test:8443", clickhouse_password="secret")
    store = ClickHouse(config)
    assert store.query("SELECT {value:String}", {"value": "' OR 1=1 --"}) == [{"events": 3}]
    request = requests[0]
    assert request.content == b"SELECT {value:String} FORMAT JSON"
    assert request.url.params["param_value"] == "' OR 1=1 --"
    assert request.url.params["readonly"] == "2"
    assert "secret" not in str(request.url)

    def fail(request):
        return httpx.Response(500, text="secret upstream SQL failure")

    monkeypatch.setattr(
        httpx, "Client", lambda **kw: client_class(**kw, transport=httpx.MockTransport(fail))
    )
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as error:
        store.query("SELECT 1", {})
    assert error.value.status_code == 503
    assert error.value.detail == "Analytics database unavailable"
    with pytest.raises(HTTPException) as error:
        ClickHouse(settings()).query("SELECT 1", {})
    assert error.value.status_code == 503


def test_default_window_is_30_days():
    window = Window(environment="test")
    assert 29 <= (window.end - window.start).total_seconds() / 86400 <= 31
    assert window.start.tzinfo is not None
    assert window.end <= datetime.now(UTC)


def test_realtime_uses_server_window_and_parameterized_filters(query_client):
    client, scope, store = query_client
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/realtime"
    filters = {key: "test' OR 1=1 --" for key in ("source", "medium", "campaign", "term", "content", "region", "city")}
    result = client.get(path, params={**PARAMS, **filters})
    assert result.status_code == 200, result.text
    data = result.json()
    assert len(data["minutes"]) == 31
    assert all(row["unique_users"] == 0 for row in data["minutes"])
    start = datetime.fromisoformat(data["start"])
    end = datetime.fromisoformat(data["end"])
    assert (end - start).total_seconds() == 1800
    assert abs((datetime.now(UTC) - end).total_seconds()) < 5
    assert len(store.calls) == 4
    for sql, params in store.calls:
        for key, value in filters.items():
            assert params[key] == value
            assert value not in sql
            assert "{" + key + ":String}" in sql


def test_event_list_exposes_redacted_parameters(query_client, monkeypatch):
    client, scope, store = query_client
    event_id = str(uuid4())

    def events(sql, params):
        store.calls.append((sql, params))
        return [{"event_id": event_id, "name": "checkout", "type": "track",
                 "properties": '{"plan":"pro","value":99,"email":"private@example.com","nested":[{"customer_email":"other@example.com","sku":"123"}]}'}]

    monkeypatch.setattr(store, "query", events)
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/events"
    response = client.get(path, params=PARAMS)
    assert response.status_code == 200, response.text
    properties = response.json()["data"][0]["properties"]
    assert properties["plan"] == "pro"
    assert properties["value"] == 99
    assert properties["email"] == "[REDACTED]"
    assert properties["nested"][0] == {"customer_email": "[REDACTED]", "sku": "123"}
    assert "private@example.com" not in response.text
    assert "other@example.com" not in response.text

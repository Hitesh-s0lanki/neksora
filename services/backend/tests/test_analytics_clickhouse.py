"""Run generated queries against a disposable ClickHouse, never a local user's DB."""

import json
import os
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from neksora_backend.analytics import Scope, analytics_store, authorized_scope, collection_receipts
from neksora_backend.main import app


@pytest.fixture
def live_analytics():
    container = os.environ.get("BACKEND_TEST_CLICKHOUSE_CONTAINER")
    if not container:
        pytest.skip("Run npm run backend:test:integration for disposable ClickHouse coverage")
    if not container.startswith("neksora-backend-clickhouse-test-"):
        pytest.fail("ClickHouse analytics tests require the disposable backend test container")
    database = "neksora_backend_test"

    def command(sql, params=None):
        result = subprocess.run(
            [
                "docker",
                "exec",
                "-i",
                container,
                "clickhouse-client",
                *([f"--database={database}"] if params is not None else []),
                *[f"--param_{key}={value}" for key, value in (params or {}).items()],
                "--multiquery",
            ],
            input=sql,
            text=True,
            capture_output=True,
            check=False,
            timeout=30,
        )
        assert result.returncode == 0, result.stderr
        return result.stdout

    command(f"CREATE DATABASE {database}")
    migrations = Path(__file__).resolve().parents[3] / "databases/clickhouse/migrations"
    for migration in sorted(migrations.glob("*.sql")):
        command(migration.read_text().replace("{database}", database))
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    now = datetime.now(UTC)
    timestamp = (now - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S.000")
    visitor = str(uuid4())
    anonymous_session, identified_session = str(uuid4()), str(uuid4())

    def event(session, *, identified=False, user="", name="", type="page", **overrides):
        return {
            "organization_id": str(scope.organization_id),
            "project_id": str(scope.project_id),
            "environment": "test",
            "event_id": str(uuid4()),
            "schema_version": 1,
            "timestamp": timestamp,
            "received_at": timestamp,
            "version": 1,
            "type": type,
            "name": name,
            "mode": "identified" if identified else "anonymous",
            "anonymous_id": visitor if identified else "",
            "user_id": user,
            "group_id": "",
            "properties": "{}",
            "sdk_name": "test",
            "sdk_version": "1",
            "context": json.dumps(
                {
                    "session": {
                        "id": session,
                        "landing_page": "https://example.com/",
                        "campaign": {"utm_source": "google", "utm_medium": "cpc", "utm_campaign": "launch", "utm_term": "analytics", "utm_content": "hero"},
                    },
                    "page": {"url": "https://example.com/"},
                    "device": {"type": "desktop", "browser": "Chrome", "os": "Linux"},
                    "geo": {"status": "resolved", "country_code": "IN", "region": "MH", "city": "Mumbai"},
                }
            ),
            **overrides,
        }

    page = event(identified_session, identified=True)
    rows = [
        event(anonymous_session),
        page,
        {**page, "version": 2},
        event(identified_session, identified=True, user="alice", type="track", name="signup"),
        event(str(uuid4()), environment="production"),
        event(str(uuid4()), project_id=str(uuid4())),
        event(str(uuid4()), organization_id=str(uuid4())),
        event(str(uuid4()), timestamp=(now - timedelta(days=5)).strftime("%Y-%m-%d %H:%M:%S.000")),
    ]
    command(
        f"INSERT INTO {database}.events_raw FORMAT JSONEachRow\n"
        + "\n".join(json.dumps(row) for row in rows)
    )

    class LiveStore:
        def query(self, sql, params):
            return json.loads(command(sql + " FORMAT JSON", params))["data"]

    app.dependency_overrides[collection_receipts] = lambda: None
    app.dependency_overrides[authorized_scope] = lambda: scope
    app.dependency_overrides[analytics_store] = LiveStore
    path = f"/v1/organizations/{scope.organization_id}/projects/{scope.project_id}/analytics/"
    params = {
        "environment": "test",
        "start": (now - timedelta(days=2)).isoformat(),
        "end": now.isoformat(),
    }
    try:
        client = TestClient(app)
        def seed_realtime():
            recent = (datetime.now(UTC) - timedelta(minutes=1)).strftime("%Y-%m-%d %H:%M:%S.000")
            page = event(identified_session, identified=True, user="alice", timestamp=recent)
            rows = [page, {**page, "version": 2},
                    event(identified_session, identified=True, user="alice", timestamp=recent),
                    event(anonymous_session, timestamp=recent),
                    event(anonymous_session, timestamp=recent, environment="production"),
                    event(anonymous_session, timestamp=recent, project_id=str(uuid4())),
                    event(anonymous_session, timestamp=recent, organization_id=str(uuid4())),
                    event(identified_session, identified=True, timestamp=(datetime.now(UTC) + timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S.000"))]
            command(f"INSERT INTO {database}.events_raw FORMAT JSONEachRow\n" + "\n".join(json.dumps(row) for row in rows))
        client.seed_realtime = seed_realtime
        yield client, path, params
    finally:
        app.dependency_overrides.pop(collection_receipts, None)
        app.dependency_overrides.pop(authorized_scope, None)
        app.dependency_overrides.pop(analytics_store, None)
        command(f"DROP DATABASE {database}")


def test_real_clickhouse_counts_dimensions_and_sessions(live_analytics):
    client, path, params = live_analytics
    response = client.get(path + "totals", params=params)
    assert response.status_code == 200, response.text
    assert response.json()["data"] == [
        {"events": 3, "pageviews": 2, "unique_users": 1, "sessions": 2}
    ]
    for interval in ("hour", "day", "week"):
        response = client.get(path + "trends", params={**params, "interval": interval})
        assert response.status_code == 200, response.text
        assert sum(int(row["events"]) for row in response.json()["data"]) == 3
    for kind in ("pages", "sources", "campaigns", "devices", "geography"):
        response = client.get(path + kind, params=params)
        assert response.status_code == 200, response.text
        rows = response.json()["data"]
        assert len(rows) == 1
        assert int(rows[0]["events"]) == (2 if kind == "pages" else 3)
        if kind == "campaigns":
            assert rows[0]["source"] == "google"
            assert rows[0]["campaign"] == "launch"
        if kind == "geography":
            assert rows[0]["country_code"] == "IN"
    response = client.get(path + "sessions", params=params)
    assert response.status_code == 200, response.text
    rows = response.json()["data"]
    assert len(rows) == 2
    assert sum(int(row["events"]) for row in rows) == 3
    assert {row["person_id"] for row in rows} == {None, "user:alice"}
    assert len(client.get(path + "sessions", params={**params, "limit": 1}).json()["data"]) == 1
    assert client.get(path + "pages", params={**params, "offset": 1}).json()["data"] == []
    empty = {**params, "start": params["end"], "end": datetime.now(UTC).isoformat()}
    assert client.get(path + "totals", params=empty).json()["data"][0]["events"] == 0


def test_real_clickhouse_comparisons_filters_status_and_discovery(live_analytics):
    client, path, params = live_analytics
    response = client.get(path + "overview", params=params)
    assert response.status_code == 200, response.text
    summary = response.json()
    assert int(summary["current"]["pageviews"]) == 2
    assert int(summary["current"]["bounced_sessions"]) == 2
    assert float(summary["current"]["bounce_rate"]) == 1
    assert int(summary["previous"]["events"]) == 0
    response = client.get(path + "totals", params={**params, "country": "US"})
    assert response.json()["data"][0]["events"] == 0
    response = client.get(path + "totals", params={**params, "event_name": "' OR 1=1 --"})
    assert response.json()["data"][0]["events"] == 0
    response = client.get(
        path + "sessions",
        params={**params, "source": "google", "device": "desktop", "country": "IN"},
    )
    assert len(response.json()["data"]) == 2
    response = client.get(path + "trends", params={**params, "timezone": "Asia/Kolkata"})
    assert response.status_code == 200, response.text
    assert response.json()["data"][0]["bucket"].endswith("00:00:00")
    assert (
        client.get(path + "trends", params={**params, "timezone": "invalid/timezone"}).status_code
        == 422
    )
    response = client.get(path + "events", params=params)
    assert response.status_code == 200, response.text
    assert len(response.json()["data"]) == 3
    assert isinstance(response.json()["data"][0]["properties"], dict)
    assert "user_id" not in response.json()["data"][0]
    signup = next(row for row in response.json()["data"] if row["name"] == "signup")
    detail = client.get(path + "events/" + signup["event_id"])
    assert detail.status_code == 200, detail.text
    customer = detail.json()["system_properties"]["$customer_id"]
    assert detail.json()["system_properties"]["$user_id"] == "alice"
    filtered = client.get(path + "events", params={**params, "customer_id": customer})
    assert filtered.status_code == 200, filtered.text
    assert len(filtered.json()["data"]) == 2
    assert client.get(path + "totals", params={**params, "customer_id": customer}).json()["data"][0]["events"] == 2
    assert client.get(path + "events", params={**params, "customer_id": str(uuid4())}).json()["data"] == []
    assert client.get(path + "events", params={**params, "customer_id": "invalid"}).status_code == 422
    response = client.get(path + "event-names", params={**params, "event_name": "signup"})
    assert response.status_code == 200, response.text
    assert int(response.json()["data"][0]["events"]) == 1
    response = client.get(path + "status")
    assert response.status_code == 200, response.text
    assert response.json()["collection_verified"] is True
    assert response.json()["processed_events"] == 4


def test_realtime_real_counts_deduplication_scope_location_and_utm(live_analytics):
    client, path, params = live_analytics
    empty = client.get(path + "realtime", params=params)
    assert empty.status_code == 200, empty.text
    assert int(empty.json()["totals"]["events"]) == 0
    assert len(empty.json()["minutes"]) == 31
    client.seed_realtime()
    response = client.get(path + "realtime", params=params)
    assert response.status_code == 200, response.text
    data = response.json()
    assert int(data["totals"]["events"]) == 3
    assert int(data["totals"]["unique_users"]) == 1
    assert int(data["totals"]["events_without_identity"]) == 1
    assert int(data["totals"]["events_without_location"]) == 0
    assert sum(int(row["events"]) for row in data["minutes"]) == 3
    assert data["geography"][0]["city"] == "Mumbai"
    assert int(data["geography"][0]["unique_users"]) == 1
    for key, value in {"source": "google", "medium": "cpc", "campaign": "launch", "term": "analytics", "content": "hero"}.items():
        assert data["campaigns"][0][key] == value
        matched = client.get(path + "realtime", params={**params, key: value})
        assert int(matched.json()["totals"]["events"]) == 3
        unmatched = client.get(path + "realtime", params={**params, key: "missing"})
        assert int(unmatched.json()["totals"]["events"]) == 0
    daily = client.get(path + "trends", params=params).json()["data"]
    assert all(int(row["unique_users"]) == 1 for row in daily)


def test_marketing_real_aggregates_utm_and_conversion_goals(live_analytics):
    from neksora_backend.marketing.evidence import snapshot
    from neksora_backend.marketing.models import MarketingSettings, Period

    client, _, params = live_analytics
    scope = app.dependency_overrides[authorized_scope]()
    store = app.dependency_overrides[analytics_store]()
    period = Period(
        kind="daily", start=datetime.fromisoformat(params["start"]),
        end=datetime.fromisoformat(params["end"]), timezone="UTC",
    )
    result = snapshot(store, scope, period, MarketingSettings(conversion_events=["signup"]))
    assert result["current"]["events"] == 3
    assert result["current"]["sessions"] == 2
    assert result["current"]["converted_sessions"] == 1
    assert result["current"]["conversion_events"] == 1
    assert result["campaigns"][0]["source"] == "google"
    assert result["campaigns"][0]["content"] == "hero"
    assert result["landing_pages"][0]["landing_page"] == "https://example.com/"
    assert result["events"] == [{"name": "signup", "events": 1}]
    missing = snapshot(store, scope, period, MarketingSettings(conversion_events=["signup'\\x"]))
    assert missing["current"]["converted_sessions"] == 0
    unconfigured = snapshot(store, scope, period, MarketingSettings())
    assert unconfigured["current"]["converted_sessions"] == 0

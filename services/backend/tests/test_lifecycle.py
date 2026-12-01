from fastapi.testclient import TestClient

from neksora_backend import main
from neksora_backend.config import Settings, get_settings


def test_real_pool_startup_readiness_and_shutdown(pool, monkeypatch):
    settings = Settings(
        database_url=pool.conninfo,
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    main.app.dependency_overrides[get_settings] = lambda: settings
    try:
        with TestClient(main.app) as client:
            assert client.get("/readyz").status_code == 200
            assert client.get("/readyz").json()["marketing"]["status"] == "missing_clickhouse"
            assert client.get("/healthz").status_code == 200
            assert client.get("/v1/organizations").status_code == 401
        assert main.app.state.pool.closed
    finally:
        main.app.dependency_overrides.clear()


def test_backend_lifespan_automatically_starts_marketing(pool, monkeypatch):
    from contextlib import asynccontextmanager

    calls = []

    @asynccontextmanager
    async def automatic(settings):
        from neksora_backend.marketing.scheduler import SchedulerState

        calls.append("started")
        yield SchedulerState("scheduled")
        calls.append("stopped")

    settings = Settings(
        database_url=pool.conninfo, clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    monkeypatch.setattr(main, "backend_scheduler", automatic)
    main.app.dependency_overrides[get_settings] = lambda: settings
    try:
        with TestClient(main.app) as client:
            assert calls == ["started"]
            assert client.get("/readyz").json()["marketing"]["status"] == "scheduled"
        assert calls == ["started", "stopped"]
        assert main.app.state.pool.closed
    finally:
        main.app.dependency_overrides.clear()

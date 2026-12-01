import asyncio
from contextlib import nullcontext
from threading import Event, get_ident

import pytest

from neksora_backend.config import Settings
from neksora_backend.marketing import scheduler


def settings(**kwargs):
    return Settings(
        database_url="postgresql://unused",
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"], **kwargs,
    )


@pytest.mark.parametrize("kwargs,has_key,expected", [
    ({"marketing_scheduler_enabled": False}, True, "disabled"),
    ({}, True, "missing_clickhouse"),
    ({"clickhouse_url": "https://analytics.example.com"}, False, "missing_agent_key"),
])
def test_startup_exposes_missing_configuration_without_running(kwargs, has_key, expected, monkeypatch):
    monkeypatch.setenv("BACKEND_AGENT_API_KEY", "test-only" if has_key else "")
    monkeypatch.setattr(scheduler, "scheduler_pool", lambda settings: pytest.fail("Must not connect"))

    async def check():
        async with scheduler.backend_scheduler(settings(**kwargs)) as state:
            assert state.snapshot()["status"] == expected
            assert state.last_checked_at is None

    asyncio.run(check())


def test_automatic_scheduler_runs_off_event_loop_and_shuts_down_cleanly(monkeypatch):
    monkeypatch.setenv("BACKEND_AGENT_API_KEY", "test-only")
    monkeypatch.setattr(scheduler, "scheduler_pool", lambda settings: nullcontext(object()))
    started, finish = Event(), Event()
    thread_ids = []
    stop_signals = []

    def scan(*args, stop, **kwargs):
        thread_ids.append(get_ident())
        stop_signals.append(stop)
        started.set()
        assert finish.wait(5)
        return 0

    monkeypatch.setattr(scheduler, "coordinated_tick", scan)

    async def check():
        try:
            async with scheduler.backend_scheduler(settings(
                clickhouse_url="https://analytics.example.com"
            )) as state:
                assert await asyncio.to_thread(started.wait, 5)
                assert state.status == "running"
                assert thread_ids == [thread_ids[0]] and thread_ids[0] != get_ident()
                finish.set()
                async with asyncio.timeout(5):
                    while state.status == "running":
                        await asyncio.sleep(0.01)
                assert state.status == "scheduled"
                assert state.last_success_at
            assert state.status == "stopped"
            assert stop_signals[0].is_set()
        finally:
            finish.set()

    asyncio.run(check())


def test_coordinated_scan_elects_one_worker_and_releases_on_exit(pool, monkeypatch):
    with pool.connection() as db:
        assert db.execute(
            "SELECT pg_try_advisory_xact_lock(%s) AS acquired", (scheduler.SCHEDULER_LOCK,)
        ).fetchone()["acquired"]
        monkeypatch.setattr(scheduler, "tick", lambda *args, **kwargs: pytest.fail("Other worker owns scan"))
        assert scheduler.coordinated_tick(pool, None) is None
    monkeypatch.setattr(scheduler, "tick", lambda *args, **kwargs: 7)
    assert scheduler.coordinated_tick(pool, None) == 7
    assert scheduler.coordinated_tick(pool, None) == 7


def test_failed_scan_releases_leader_lock(pool, monkeypatch):
    def failure(*args, **kwargs):
        raise RuntimeError("Test scan failure")

    monkeypatch.setattr(scheduler, "tick", failure)
    with pytest.raises(RuntimeError):
        scheduler.coordinated_tick(pool, None)
    monkeypatch.setattr(scheduler, "tick", lambda *args, **kwargs: 0)
    assert scheduler.coordinated_tick(pool, None) == 0

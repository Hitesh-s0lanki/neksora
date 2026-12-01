"""Run with python -m neksora_backend.marketing.scheduler [--once]."""

import argparse
import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from threading import Event
from uuid import UUID

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from ..analytics import ClickHouse
from ..agents.base_agent import AgentConfig
from ..config import get_settings
from .service import run_project

logger = logging.getLogger(__name__)
SCHEDULER_LOCK = 0x4E454B534D4B5401


def tick(pool, store, *, now=None, project_id: UUID | None = None, stop: Event | None = None):
    now = now if now is not None else datetime.now(UTC)
    # Keyset pagination keeps all enabled projects eligible without loading an
    # unbounded list. Claims prevent duplicate execution across scheduler replicas.
    cursor = UUID(int=0)
    count = 0
    while True:
        if stop is not None and stop.is_set():
            return count
        with pool.connection() as db:
            rows = db.execute(
                """SELECT p.id FROM neksora_ingestion.projects p
                LEFT JOIN neksora_backend.marketing_settings s ON s.project_id=p.id
                WHERE p.enabled AND coalesce(s.enabled,true) AND p.id>%s
                AND (%s::uuid IS NULL OR p.id=%s) ORDER BY p.id LIMIT 100""",
                (cursor, project_id, project_id),
            ).fetchall()
        if not rows:
            break
        for row in rows:
            if stop is not None and stop.is_set():
                return count
            try:
                count += run_project(pool, store, row["id"], now=now)
            except Exception:
                logger.warning("marketing_project_failed project_id=%s", row["id"])
            cursor = row["id"]
    with pool.connection() as db:
        db.execute(
            "DELETE FROM neksora_backend.marketing_reports "
            "WHERE period_end<now()-interval '90 days'"
        )
    return count


def coordinated_tick(pool, store, **kwargs):
    """One active scan across API workers, replicas, and optional cron processes.

    Use a dedicated scheduler pool with at least two connections: one holds the
    transaction-scoped advisory lock, the other performs short report operations.
    PostgreSQL releases the lock on disconnect/crash without manual cleanup.
    """
    with pool.connection() as db:
        locked = db.execute(
            "SELECT pg_try_advisory_xact_lock(%s) AS acquired", (SCHEDULER_LOCK,)
        ).fetchone()["acquired"]
        if not locked:
            return None
        return tick(pool, store, **kwargs)


class SchedulerState:
    def __init__(self, status: str):
        self.status = status
        self.last_checked_at = None
        self.last_success_at = None

    def snapshot(self):
        return {
            "status": self.status,
            "last_checked_at": self.last_checked_at,
            "last_success_at": self.last_success_at,
        }


def scheduler_pool(settings):
    # Separate from HTTP connections; even BACKEND_POOL_SIZE=1 stays usable while
    # a model call is running. Only the elected worker scans/projects generates.
    return ConnectionPool(
        settings.database_url, min_size=0, max_size=3, timeout=5, max_waiting=10,
        kwargs={"row_factory": dict_row, "options": "-c statement_timeout=5000"},
    )


@asynccontextmanager
async def backend_scheduler(settings):
    """Start and stop the scheduler with FastAPI; never block its event loop."""
    state = SchedulerState("starting")
    if not settings.marketing_scheduler_enabled:
        state.status = "disabled"
    elif not settings.clickhouse_url:
        state.status = "missing_clickhouse"
    elif not AgentConfig().api_key.get_secret_value():
        state.status = "missing_agent_key"
    if state.status != "starting":
        logger.warning("marketing_scheduler_not_started status=%s", state.status)
        yield state
        return

    stop = Event()
    wake = asyncio.Event()

    async def supervise():
        while not stop.is_set():
            state.status = "running"
            state.last_checked_at = datetime.now(UTC).isoformat()
            try:
                def run_scan():
                    # Own the pool in the worker thread, including cleanup. A
                    # shutdown waits for in-flight work before closing resources.
                    with scheduler_pool(settings) as pool:
                        return coordinated_tick(pool, ClickHouse(settings), stop=stop)

                completed = await asyncio.to_thread(run_scan)
                state.status = "standby" if completed is None else "scheduled"
                state.last_success_at = datetime.now(UTC).isoformat()
            except Exception as exc:
                state.status = "error"
                logger.error("marketing_scheduler_tick_failed error_type=%s", type(exc).__name__)
            if not stop.is_set():
                try:
                    await asyncio.wait_for(wake.wait(), timeout=60)
                except TimeoutError:
                    pass

    task = asyncio.create_task(supervise(), name="marketing-scheduler")
    logger.info("marketing_scheduler_started interval_seconds=60")
    try:
        yield state
    finally:
        stop.set()
        wake.set()
        # Do not cancel to_thread(): that would leave a generation using closed
        # resources. Finish the bounded in-flight project, then stop the scan.
        await task
        state.status = "stopped"


def main():
    parser = argparse.ArgumentParser(description="Generate due 06:00 marketing recommendations")
    parser.add_argument("--once", action="store_true", help="One tick for cron, then exit")
    parser.add_argument("--project-id", type=UUID, help="Limit to one backend-owned project")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    settings = get_settings()
    if not settings.clickhouse_url:
        raise SystemExit("Configure BACKEND_CLICKHOUSE_URL before starting marketing analysis")
    if not AgentConfig().api_key.get_secret_value():
        raise SystemExit(
            "Configure BACKEND_AGENT_API_KEY or OPENAI_API_KEY before starting marketing analysis"
        )
    with scheduler_pool(settings) as pool:
        while True:
            try:
                completed = coordinated_tick(pool, ClickHouse(settings), project_id=args.project_id)
                logger.info("marketing_tick_completed reports=%s", completed)
            except Exception:
                logger.error("marketing_tick_failed")
                if args.once:
                    raise SystemExit(1) from None
            if args.once:
                return
            Event().wait(60)


if __name__ == "__main__":
    main()

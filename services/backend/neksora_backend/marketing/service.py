"""Durable idempotency, short database transactions and bounded report retries."""

import asyncio
import logging
from datetime import UTC, datetime
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb

from ..agents.base_agent import AgentConfig
from ..analytics import ClickHouse, Scope
from .agents import PROMPT_VERSION, generate_suggestions
from .evidence import MIN_SESSIONS, build_findings, snapshot
from .models import MarketingSettings, Period
from .periods import due_periods

logger = logging.getLogger(__name__)


def load_project(db, project_id: UUID):
    row = db.execute(
        """SELECT p.id,p.organization_id,p.environment,p.enabled AS project_enabled,
        s.enabled,s.timezone,s.conversion_events,
        EXISTS (SELECT 1 FROM neksora_lifecycle.jobs j WHERE j.project_id=p.id
            AND j.environment=p.environment AND j.kind='delete' AND j.state='pending')
            AS deletion_pending
        FROM neksora_ingestion.projects p
        LEFT JOIN neksora_backend.marketing_settings s ON s.project_id=p.id
        WHERE p.id=%s""",
        (project_id,),
    ).fetchone()
    if not row:
        raise ValueError("Project no longer exists")
    settings = MarketingSettings(
        **{
            key: row[key]
            for key in ("enabled", "timezone", "conversion_events")
            if row[key] is not None
        }
    )
    scope = Scope(
        organization_id=row["organization_id"],
        project_id=row["id"],
        environment=row["environment"],
    )
    return scope, settings, row["project_enabled"] and not row["deletion_pending"]


def claim_report(db, scope: Scope, period: Period):
    token = uuid4()
    args = (
        scope.organization_id,
        scope.project_id,
        scope.environment,
        period.kind,
        period.start,
        period.end,
        period.timezone,
        token,
    )
    row = db.execute(
        """INSERT INTO neksora_backend.marketing_reports
        (organization_id,project_id,environment,kind,period_start,period_end,timezone,status,lease_token)
        VALUES (%s,%s,%s,%s,%s,%s,%s,'running',%s)
        ON CONFLICT (project_id,environment,kind,period_start,period_end,timezone)
        DO UPDATE SET status='running', attempts=marketing_reports.attempts+1,
            lease_token=EXCLUDED.lease_token, started_at=now(), error_code=NULL
        WHERE marketing_reports.attempts < 3 AND (
            (marketing_reports.status='failed'
                AND marketing_reports.started_at < now()-interval '5 minutes')
            OR (marketing_reports.status='running'
                AND marketing_reports.started_at < now()-interval '15 minutes'))
        RETURNING id,lease_token""",
        args,
    ).fetchone()
    return row


def run_project(
    pool,
    store: ClickHouse,
    project_id: UUID,
    *,
    now: datetime | None = None,
    config: AgentConfig | None = None,
    generator=generate_suggestions,
) -> int:
    now = now if now is not None else datetime.now(UTC)
    with pool.connection() as db:
        scope, settings, enabled = load_project(db, project_id)
    if not enabled or not settings.enabled:
        return 0
    completed = 0

    def check_access():
        # Trusted service job, never a model-selected tenant. Recheck configuration
        # and environment during every model stage and before saving results.
        with pool.connection() as db:
            fresh_scope, fresh_settings, project_enabled = load_project(db, project_id)
        if not project_enabled or fresh_scope != scope or fresh_settings != settings:
            raise ValueError("Project configuration changed during analysis")

    for period in due_periods(now, settings.timezone):
        with pool.connection() as db:
            claim = claim_report(db, scope, period)
        if not claim:
            continue
        try:
            check_access()
            evidence = snapshot(store, scope, period, settings)
            findings = build_findings(evidence)
            suggestions = []
            if findings:
                suggestions = asyncio.run(
                    generator(
                        findings,
                        authorize=check_access,
                        config=config,
                    )
                )
            check_access()
            status = "complete" if suggestions else "insufficient_data"
            reason = (
                None
                if suggestions
                else (
                    f"At least {MIN_SESSIONS} sessions are needed for marketing recommendations."
                    if evidence["current"]["sessions"] < MIN_SESSIONS
                    else "The reviewed evidence did not support a recommendation."
                )
            )
            payload = {
                "prompt_version": PROMPT_VERSION,
                "model": (config if config is not None else AgentConfig()).model,
                "settings": settings.model_dump(),
                "evidence": evidence,
                "findings": [f.model_dump() for f in findings],
                "suggestions": suggestions,
                "reason": reason,
            }
            with pool.connection() as db:
                updated = db.execute(
                    """UPDATE neksora_backend.marketing_reports SET status=%s,payload=%s,
                    completed_at=now(),error_code=NULL WHERE id=%s AND lease_token=%s
                    AND status='running'""",
                    (status, Jsonb(payload), claim["id"], claim["lease_token"]),
                )
            completed += updated.rowcount
        except Exception as exc:
            # Never save provider response bodies, credentials or prompt text as errors.
            logger.warning(
                "marketing_report_failed report_id=%s error_type=%s",
                claim["id"], type(exc).__name__,
            )
            with pool.connection() as db:
                db.execute(
                    """UPDATE neksora_backend.marketing_reports SET status='failed',
                    error_code='analysis_failed',completed_at=now(),payload=NULL
                    WHERE id=%s AND lease_token=%s AND status='running'""",
                    (claim["id"], claim["lease_token"]),
                )
    return completed

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from psycopg import Connection

from ..access import authorize, project
from ..analytics import Scope, authorized_scope
from ..auth import current_user
from ..db import connection
from .models import MarketingSettings, ReportKind

router = APIRouter(
    prefix="/v1/organizations/{organization_id}/projects/{project_id}/recommendations",
    tags=["marketing recommendations"],
)


@router.get("/settings", response_model=MarketingSettings)
def read_settings(
    scope: Scope = Depends(authorized_scope),
    db: Connection = Depends(connection, scope="function"),
):
    row = db.execute(
        "SELECT enabled,timezone,conversion_events FROM neksora_backend.marketing_settings "
        "WHERE project_id=%s",
        (scope.project_id,),
    ).fetchone()
    return MarketingSettings(**row) if row else MarketingSettings()


@router.put("/settings", response_model=MarketingSettings)
def write_settings(
    organization_id: UUID,
    project_id: UUID,
    body: MarketingSettings,
    user: str = Depends(current_user),
    db: Connection = Depends(connection, scope="function"),
):
    authorize(db, organization_id, user, write=True)
    project(db, organization_id, project_id)
    db.execute(
        """INSERT INTO neksora_backend.marketing_settings
        (project_id,enabled,timezone,conversion_events) VALUES (%s,%s,%s,%s)
        ON CONFLICT (project_id) DO UPDATE SET enabled=EXCLUDED.enabled,
        timezone=EXCLUDED.timezone,conversion_events=EXCLUDED.conversion_events,updated_at=now()""",
        (project_id, body.enabled, body.timezone, body.conversion_events),
    )
    return body


@router.get("")
def reports(
    kind: ReportKind | None = None,
    limit: Annotated[int, Query(ge=1, le=31)] = 14,
    scope: Scope = Depends(authorized_scope),
    db: Connection = Depends(connection, scope="function"),
):
    rows = db.execute(
        """SELECT id,kind,period_start,period_end,timezone,status,attempts,
        started_at,completed_at,error_code,payload FROM neksora_backend.marketing_reports
        WHERE organization_id=%s AND project_id=%s AND environment=%s
        AND (%s::text IS NULL OR kind=%s) AND period_end>=now()-interval '90 days'
        ORDER BY period_end DESC,kind LIMIT %s""",
        (scope.organization_id, scope.project_id, scope.environment, kind, kind, limit),
    ).fetchall()
    return {"reports": rows}

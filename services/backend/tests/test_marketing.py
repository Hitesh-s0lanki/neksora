import asyncio
import json
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from neksora_backend.auth import current_user
from neksora_backend.main import app
from neksora_backend.marketing.agents import generate_suggestions
from neksora_backend.marketing.evidence import build_findings, snapshot
from neksora_backend.marketing.models import MarketingSettings, Period
from neksora_backend.marketing.periods import comparison_period, due_periods
from neksora_backend.marketing.service import claim_report, load_project, run_project


@pytest.mark.parametrize(
    "now,expected",
    [
        ("2026-12-01T00:29:59+00:00", []),  # 05:59:59 IST
        ("2026-12-01T00:30:00+00:00", ["daily", "monthly"]),
        ("2026-12-05T00:30:00+00:00", ["daily"]),
        ("2026-12-06T00:30:00+00:00", ["weekly"]),
        ("2026-11-01T00:30:00+00:00", ["weekly", "monthly"]),
    ],
)
def test_schedule_only_closed_periods(now, expected):
    periods = due_periods(datetime.fromisoformat(now), "Asia/Kolkata")
    assert [period.kind for period in periods] == expected
    assert all(period.end < datetime.fromisoformat(now) for period in periods)


def test_week_and_month_boundaries_and_leap_year():
    week = due_periods(datetime(2026, 12, 6, 12, tzinfo=UTC), "Asia/Kolkata")[0]
    assert week.start.isoformat() == "2026-11-28T18:30:00+00:00"
    assert week.end.isoformat() == "2026-12-05T18:30:00+00:00"
    month = due_periods(datetime(2024, 3, 1, 12, tzinfo=UTC), "Asia/Kolkata")[1]
    assert (month.end - month.start).days == 29
    prior = comparison_period(month)
    assert (prior.end - prior.start).days == 31
    january = due_periods(datetime(2026, 1, 1, 12, tzinfo=UTC), "UTC")[1]
    assert january.start == datetime(2025, 12, 1, tzinfo=UTC)


def test_dst_uses_local_calendar_day():
    period = due_periods(datetime(2026, 3, 9, 12, tzinfo=UTC), "America/New_York")[0]
    assert (period.end - period.start).total_seconds() == 23 * 3600
    assert (comparison_period(period).end - comparison_period(period).start).days == 1
    with pytest.raises(ValueError):
        due_periods(datetime(2026, 12, 1), "UTC")


@pytest.mark.parametrize(
    "settings",
    [
        {"timezone": "Invalid/Zone"},
        {"timezone": "x" * 101},
        {"conversion_events": [" "]},
        {"conversion_events": ["event"] * 21},
        {"extra": "not allowed"},
    ],
)
def test_invalid_settings(settings):
    with pytest.raises(ValidationError):
        MarketingSettings(**settings)


class Store:
    def __init__(self, sessions=100):
        self.calls = []
        self.sessions = sessions

    def query(self, sql, params):
        self.calls.append((sql, params))
        metrics = {
            "events": 200,
            "sessions": self.sessions,
            "pageviews": 120,
            "converted_sessions": 10,
            "conversion_events": 15,
        }
        if "GROUP BY name" in sql:
            return [{"name": "purchase", "events": 15}]
        if "GROUP BY source" in sql:
            return [
                {
                    **metrics,
                    "source": "google",
                    "medium": "cpc",
                    "campaign": "launch",
                    "term": "analytics",
                    "content": "hero",
                }
            ]
        if "GROUP BY landing_page" in sql:
            return [{**metrics, "landing_page": "https://example.com/"}]
        return [metrics]


def evidence(sessions=100, goals=None):
    from neksora_backend.analytics import Scope

    period = Period(
        kind="daily",
        start=datetime(2026, 11, 1, tzinfo=UTC),
        end=datetime(2026, 11, 2, tzinfo=UTC),
        timezone="UTC",
    )
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    store = Store(sessions)
    data = snapshot(store, scope, period, MarketingSettings(conversion_events=goals or []))
    return data, store, scope


def test_evidence_is_tenant_scoped_bounded_and_uses_explicit_goals():
    data, store, scope = evidence(goals=["purchase'\\event"])
    assert len(store.calls) == 5
    for sql, params in store.calls:
        assert "organization_id = {organization_id:UUID}" in sql
        assert "project_id = {project_id:UUID}" in sql
        assert params["project_id"] == scope.project_id
        assert params["environment"] == "test"
        assert "{start:DateTime64" in sql
        assert "events_raw" not in sql
        assert "purchase'" not in sql
    assert store.calls[0][1]["conversion_events"] == "['purchase\\'\\\\event']"
    assert data["campaigns"][0]["content"] == "hero"
    assert data["conversion_event_names"] == ["purchase'\\event"]


def test_findings_use_measured_values_and_do_not_infer_goals():
    data, _, _ = evidence()
    findings = build_findings(data)
    assert any("No conversion events" in f.observation for f in findings)
    assert not any(f.category == "conversion" for f in findings)
    assert build_findings({**data, "current": {**data["current"], "sessions": 29}}) == []
    data["conversion_event_names"] = ["purchase"]
    findings = build_findings(data)
    assert any("10 of 100" in f.observation and "10.0%" in f.observation for f in findings)
    assert any(f.category == "utm" for f in findings)


def test_monthly_comparison_normalizes_unequal_month_lengths():
    data, _, _ = evidence()
    month = due_periods(datetime(2026, 4, 1, 12, tzinfo=UTC), "UTC")[1]
    data["period"] = month.model_dump(mode="json")
    data["comparison_period"] = comparison_period(month).model_dump(mode="json")
    data["current"]["sessions"] = 310
    data["previous"] = {**data["previous"], "sessions": 280}
    findings = build_findings(data)
    assert not any("changed by" in finding.observation for finding in findings)


def factory(responses, captured):
    class Stage:
        async def arun(self, query):
            captured.append(query)
            return {"structured_response": responses.pop(0)}

    return lambda cls: Stage()


def test_analysis_review_and_suggestions_are_evidence_linked():
    data, _, _ = evidence()
    findings = build_findings(data)
    captured = []
    choices = [
        {"finding_ids": ["finding-1"]},
        {"finding_ids": ["finding-1"]},
        {"suggestions": [{"finding_id": "finding-1", "action_id": "traffic_review"}]},
    ]
    rendered = asyncio.run(
        generate_suggestions(
            findings,
            authorize=lambda: None,
            stage_factory=factory(choices, captured),
        )
    )
    assert len(captured) == 3
    assert rendered[0]["observation"] == findings[0].observation
    assert rendered[0]["steps"]
    assert rendered[0]["evidence"] == findings[0].evidence
    assert "https://example.com" not in "".join(captured)


@pytest.mark.parametrize(
    "responses",
    [
        [{"finding_ids": ["fabricated"]}],
        [{"finding_ids": ["finding-1", "finding-1"]}],
        [{"finding_ids": ["finding-1"]}, {"finding_ids": ["finding-2"]}],
        [
            {"finding_ids": ["finding-1"]},
            {"finding_ids": ["finding-1"]},
            {"suggestions": [{"finding_id": "finding-1", "action_id": "invented-uplift"}]},
        ],
    ],
)
def test_unsubstantiated_agent_outputs_are_rejected(responses):
    data, _, _ = evidence()
    with pytest.raises(ValueError):
        asyncio.run(
            generate_suggestions(
                build_findings(data),
                authorize=lambda: None,
                stage_factory=factory(responses, []),
            )
        )


def test_review_can_abstain():
    data, _, _ = evidence()
    result = asyncio.run(
        generate_suggestions(
            build_findings(data),
            authorize=lambda: None,
            stage_factory=factory([{"finding_ids": ["finding-1"]}, {"finding_ids": []}], []),
        )
    )
    assert result == []


def test_marketing_agent_runs_schema_tool_output_through_base_runtime():
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage

    from neksora_backend.agents import AgentConfig
    from neksora_backend.marketing.agents import MarketingAnalysisAgent

    class Model(GenericFakeChatModel):
        def bind_tools(self, tools, **kwargs):
            return self

    agent = MarketingAnalysisAgent(
        config=AgentConfig(api_key=""),
        authorize=lambda: None,
        llm=Model(messages=iter([AIMessage(content="", tool_calls=[{
            "name": "Selection", "args": {"finding_ids": ["finding-1"]}, "id": "selection-1",
        }])])),
    )
    result = agent.run('{"findings":[{"id":"finding-1","observation":"100 sessions"}]}')
    assert result["structured_response"].finding_ids == ["finding-1"]


def test_suggestion_agent_uses_schema_tool_instead_of_parsing_text_envelope():
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage

    from neksora_backend.agents import AgentConfig
    from neksora_backend.marketing.agents import MarketingSuggestionAgent

    class Model(GenericFakeChatModel):
        def bind_tools(self, tools, **kwargs):
            assert any(tool.name == "Suggestions" for tool in tools)
            return self

    # Repeated text envelopes must never be parsed as the plan. Only the validated
    # tool arguments define the structured result.
    plan = {"suggestions": [{"finding_id": "finding-1", "action_id": "configure_goals"}]}
    agent = MarketingSuggestionAgent(
        config=AgentConfig(api_key=""), authorize=lambda: None,
        llm=Model(messages=iter([AIMessage(
            content='{"suggestions":[]}\n{"suggestions":[]}',
            tool_calls=[{"name": "Suggestions", "args": plan, "id": "plan-1"}],
        )])),
    )
    result = agent.run("Select the supported next step")
    assert result["structured_response"].model_dump() == plan


def test_settings_access_and_report_tenant_isolation(client, project_path, pool):
    assert (
        client.get(project_path + "/recommendations/settings").json()["timezone"] == "Asia/Kolkata"
    )
    body = {"enabled": True, "timezone": "UTC", "conversion_events": ["purchase"]}
    assert client.put(project_path + "/recommendations/settings", json=body).status_code == 200
    assert client.get(project_path + "/recommendations/settings").json() == body
    org = project_path.split("/")[3]
    client.post(f"/v1/organizations/{org}/memberships", json={"user_id": "user_reader"})
    app.dependency_overrides[current_user] = lambda: "user_reader"
    assert client.put(project_path + "/recommendations/settings", json=body).status_code == 403
    assert client.get(project_path + "/recommendations").status_code == 200
    other = project_path.replace(org, str(uuid4()))
    assert client.get(other + "/recommendations").status_code == 404
    assert client.get(project_path + "/recommendations", params={"limit": 32}).status_code == 422
    assert client.get(project_path + "/recommendations", params={"kind": "sql"}).status_code == 422


def test_report_persistence_idempotency_and_lease_retries(client, project_path, pool):
    project_id = UUID(project_path.split("/")[-1])

    async def generate(findings, **kwargs):
        kwargs["authorize"]()
        return [{"finding_id": findings[0].id, "steps": ["Review traffic"]}]

    now = datetime.now(UTC).replace(hour=12)
    store = Store()
    assert run_project(pool, store, project_id, now=now, generator=generate) >= 1
    read_count = len(store.calls)
    assert run_project(pool, store, project_id, now=now, generator=generate) == 0
    assert len(store.calls) == read_count
    response = client.get(project_path + "/recommendations")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    reports = response.json()["reports"]
    assert reports[0]["status"] == "complete"
    assert reports[0]["payload"]["evidence"]["current"]["sessions"] == 100
    assert json.dumps(reports).find("api_key") == -1

    with pool.connection() as db:
        scope, _, _ = load_project(db, project_id)
        period = due_periods(now, "Asia/Kolkata")[0]
        assert claim_report(db, scope, period) is None
        db.execute(
            "UPDATE neksora_backend.marketing_reports SET status='failed', "
            "started_at=now()-interval '20 minutes' WHERE project_id=%s",
            (project_id,),
        )
        retry = claim_report(db, scope, period)
        assert retry
        assert claim_report(db, scope, period) is None
        db.execute(
            "UPDATE neksora_backend.marketing_reports SET status='running', "
            "started_at=now()-interval '20 minutes' WHERE id=%s",
            (retry["id"],),
        )
        takeover = claim_report(db, scope, period)
        assert takeover and takeover["lease_token"] != retry["lease_token"]
        db.execute(
            "UPDATE neksora_backend.marketing_reports SET status='failed', "
            "started_at=now()-interval '20 minutes' WHERE id=%s",
            (retry["id"],),
        )
        assert claim_report(db, scope, period) is None  # Three attempts exhausted.


def test_sparse_data_never_calls_the_model(client, project_path, pool):
    async def forbidden(*args, **kwargs):
        pytest.fail("Sparse data must not generate model recommendations")

    project_id = UUID(project_path.split("/")[-1])
    run_project(
        pool, Store(0), project_id, now=datetime.now(UTC).replace(hour=12), generator=forbidden
    )
    report = client.get(project_path + "/recommendations").json()["reports"][0]
    assert report["status"] == "insufficient_data"
    assert report["payload"]["suggestions"] == []


def test_privacy_delete_invalidates_reports_and_blocks_generation(client, project_path, pool):
    project_id = UUID(project_path.split("/")[-1])
    run_project(pool, Store(0), project_id, now=datetime.now(UTC).replace(hour=12))
    response = client.post(
        project_path + "/jobs",
        json={
            "kind": "delete",
            "subject_kind": "user",
            "subject_value": "alice",
        },
    )
    assert response.status_code == 202
    assert client.get(project_path + "/recommendations").json()["reports"] == []
    assert run_project(pool, Store(), project_id, now=datetime.now(UTC).replace(hour=12)) == 0

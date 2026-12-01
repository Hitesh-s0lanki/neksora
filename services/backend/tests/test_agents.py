import asyncio
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi import HTTPException
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, ToolMessage
from pydantic import ValidationError

from neksora_backend.agents import AgentConfig, AgentRunSettings, AnalyticsAgent, BaseAgent
from neksora_backend.analytics import Scope, Window


class ToolModel(GenericFakeChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


class Store:
    def __init__(self):
        self.calls = []

    def query(self, sql, params):
        self.calls.append((sql, params))
        return [{"events": 12, "pageviews": 5, "unique_users": 3, "sessions": 4}]


def make_agent(**kwargs):
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    window = Window(
        environment="test", start=datetime(2026, 11, 1, tzinfo=UTC),
        end=datetime(2026, 11, 2, tzinfo=UTC), country="IN", timezone="Asia/Kolkata",
    )
    store = Store()
    agent = AnalyticsAgent(
        scope=scope, window=window, store=store,
        authorize=kwargs.pop("authorize", lambda scope: None),
        config=AgentConfig(api_key="", _env_file=None), **kwargs,
    )
    return agent, scope, window, store


def test_model_tool_loop_returns_reproducible_evidence():
    checks = []
    model = ToolModel(messages=iter([
        AIMessage(content="", tool_calls=[{
            "name": "analytics_totals", "args": {}, "id": "totals-1",
        }]),
        AIMessage(content="There were 12 events.", usage_metadata={
            "input_tokens": 10, "output_tokens": 6, "total_tokens": 16,
        }),
    ]))
    agent, scope, window, store = make_agent(llm=model, authorize=checks.append)
    result = agent.run("How much traffic did we have?")
    evidence = next(m for m in result["messages"] if isinstance(m, ToolMessage))
    assert '"events": 12' in evidence.content
    assert '"country": "IN"' in evidence.content
    assert window.start.isoformat().replace("+00:00", "Z") in evidence.content
    assert result["messages"][-1].usage_metadata["total_tokens"] == 16
    assert len(checks) == 3  # Before run, before data read, before returning the answer.
    sql, params = store.calls[0]
    assert params["organization_id"] == scope.organization_id
    assert params["project_id"] == scope.project_id
    assert params["country"] == "IN"
    assert "country_code = {country:String}" in sql


def test_tools_cannot_be_retargeted_by_caller_mutations():
    agent, scope, window, store = make_agent()
    original = scope.project_id
    scope.project_id = uuid4()
    window.country = "US"
    for tool in agent.get_tools():
        tool.invoke({})
    assert len(store.calls) == 2
    assert all(p["project_id"] == original and p["country"] == "IN" for _, p in store.calls)
    assert "GROUP BY bucket" in store.calls[1][0]


def test_access_revoked_before_tool_does_not_read():
    def denied(scope):
        raise HTTPException(403, "Access revoked")

    agent, _, _, store = make_agent(authorize=denied)
    with pytest.raises(HTTPException):
        agent.run("Traffic?")
    with pytest.raises(HTTPException):
        agent.get_tools()[0].invoke({})
    assert store.calls == []


def test_environment_mismatch_is_rejected():
    scope = Scope(organization_id=uuid4(), project_id=uuid4(), environment="test")
    with pytest.raises(HTTPException):
        AnalyticsAgent(
            scope=scope, window=Window(environment="production"), store=Store(),
            authorize=lambda scope: None,
        )


@pytest.mark.parametrize("query", ["", "  ", None, "x" * 16001])
def test_invalid_input_never_calls_model(query):
    agent, _, _, store = make_agent()
    with pytest.raises(ValueError):
        agent.run(query)
    assert store.calls == []


@pytest.mark.parametrize("name", ["../config", "/etc/passwd", "base_agent.md", ""])
def test_prompt_paths_are_bounded(name):
    with pytest.raises(ValueError):
        BaseAgent.load_prompt(name)


def test_missing_key_fails_lazily_and_secrets_are_hidden():
    agent, _, _, _ = make_agent()
    assert "api_key" not in repr(AgentConfig(api_key="private-test-key"))
    with pytest.raises(ValueError, match="BACKEND_AGENT_API_KEY"):
        agent.run("Traffic?")


def test_standard_openai_key_alias_and_backend_override(monkeypatch):
    monkeypatch.delenv("BACKEND_AGENT_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "standard-test-key")
    assert AgentConfig().api_key.get_secret_value() == "standard-test-key"
    assert AgentConfig(api_key="").api_key.get_secret_value() == ""
    monkeypatch.setenv("BACKEND_AGENT_API_KEY", "backend-test-key")
    assert AgentConfig().api_key.get_secret_value() == "backend-test-key"


@pytest.mark.parametrize("config", [
    {"timeout_seconds": float("nan")}, {"model": "  "}, {"max_retries": -1},
])
def test_invalid_config(config):
    with pytest.raises(ValidationError):
        AgentConfig(**config)


def test_model_call_budget_stops_repeated_tool_calls():
    call = AIMessage(content="", tool_calls=[{
        "name": "analytics_totals", "args": {}, "id": "totals-1",
    }])
    agent, _, _, store = make_agent(
        llm=ToolModel(messages=iter([call, call, call])),
        settings=AgentRunSettings(max_model_calls=1),
    )
    with pytest.raises(Exception, match="[Mm]odel call"):
        agent.run("Traffic?")
    assert len(store.calls) == 1


def test_async_deadline_and_sync_loop_guard(monkeypatch):
    class SlowRuntime:
        async def ainvoke(self, *args, **kwargs):
            await asyncio.sleep(10)

    agent, _, _, _ = make_agent(
        llm=ToolModel(messages=iter([])), settings=AgentRunSettings(timeout_seconds=0.01),
    )
    monkeypatch.setattr(agent, "create_runtime", lambda model: SlowRuntime())
    with pytest.raises(TimeoutError):
        asyncio.run(agent.arun("Traffic?"))

    async def check():
        with pytest.raises(RuntimeError, match="arun"):
            agent.run("Traffic?")

    asyncio.run(check())


def test_tool_budget_prevents_additional_reads():
    call = AIMessage(content="", tool_calls=[{
        "name": "analytics_totals", "args": {}, "id": "totals-1",
    }])
    agent, _, _, store = make_agent(
        llm=ToolModel(messages=iter([call, call, call])),
        settings=AgentRunSettings(max_tool_calls=1),
    )
    with pytest.raises(Exception, match="[Tt]ool call"):
        agent.run("Traffic?")
    assert len(store.calls) == 1


def test_revoked_access_blocks_final_answer():
    count = 0

    def check(scope):
        nonlocal count
        count += 1
        if count > 1:
            raise HTTPException(403, "Access revoked")

    agent, _, _, _ = make_agent(
        llm=ToolModel(messages=iter([AIMessage(content="An answer")])), authorize=check,
    )
    with pytest.raises(HTTPException):
        agent.run("Traffic?")


def test_database_failure_is_not_converted_to_an_insight(monkeypatch):
    call = AIMessage(content="", tool_calls=[{
        "name": "analytics_totals", "args": {}, "id": "totals-1",
    }])
    agent, _, _, store = make_agent(llm=ToolModel(messages=iter([call])))

    def unavailable(*args):
        raise HTTPException(503, "Analytics database unavailable")

    monkeypatch.setattr(store, "query", unavailable)
    with pytest.raises(HTTPException) as error:
        agent.run("Traffic?")
    assert error.value.status_code == 503

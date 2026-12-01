"""Aggregate-only tools bound to a trusted scope and reporting window."""

from collections.abc import Callable

from fastapi import HTTPException
from langchain_core.tools import BaseTool, tool

from ..analytics import ClickHouse, Scope, Window, totals, trends
from .base_agent import BaseAgent


class AnalyticsAgent(BaseAgent):
    prompt_name = "analytics_agent"

    def __init__(
        self,
        *,
        scope: Scope,
        window: Window,
        store: ClickHouse,
        authorize: Callable[[Scope], None],
        **kwargs,
    ):
        super().__init__(**kwargs)
        # Revalidate and copy: caller mutations cannot retarget an existing agent.
        self._scope = Scope.model_validate(scope.model_dump())
        self._window = Window.model_validate(window.model_dump())
        self._store = store
        self._check_access = authorize
        if self._window.environment != self._scope.environment:
            raise HTTPException(422, "environment must match the project's environment")

    def authorize(self) -> None:
        # A fresh copy prevents the callback from changing the tool's bound scope.
        self._check_access(self._scope.model_copy(deep=True))

    def get_tools(self) -> list[BaseTool]:
        @tool
        def analytics_totals() -> dict:
            """Read aggregate events, pageviews, unique users and sessions for the bound window."""
            self.authorize()
            result = totals(window=self._window, scope=self._scope, store=self._store)
            return {
                "definition": "Event count, page event count, distinct people and distinct sessions",
                "window": self._window.model_dump(mode="json"),
                **result.model_dump(mode="json"),
            }

        @tool
        def analytics_daily_trends() -> dict:
            """Read daily aggregate traffic trends for the bound window and reporting timezone."""
            self.authorize()
            result = trends(
                window=self._window, interval="day", scope=self._scope, store=self._store
            )
            return {
                "definition": "Events, pageviews, distinct people and sessions grouped by day",
                "window": self._window.model_dump(mode="json"),
                **result.model_dump(mode="json"),
            }

        return [analytics_totals, analytics_daily_trends]

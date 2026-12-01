"""Analysis → independent review → plain-language strategy selection."""

import asyncio
import json
from collections.abc import Callable

from ..agents.base_agent import AgentConfig, BaseAgent
from .evidence import ACTIONS
from .models import Finding, Selection, Suggestions

PROMPT_VERSION = "marketing-v1"


class MarketingStage(BaseAgent):
    response_schema = Selection

    def __init__(self, *, authorize: Callable[[], None], **kwargs):
        super().__init__(**kwargs)
        self._authorize = authorize

    def authorize(self):
        self._authorize()

    def get_tools(self):
        # Evidence is computed by governed backend reads before this pipeline.
        return ()


class MarketingAnalysisAgent(MarketingStage):
    prompt_name = "marketing_analysis"


class MarketingReviewAgent(MarketingStage):
    prompt_name = "marketing_review"


class MarketingSuggestionAgent(MarketingStage):
    prompt_name = "marketing_suggestions"
    response_schema = Suggestions


def validate_selection(selection: Selection, allowed: set[str]) -> list[str]:
    selected = selection.finding_ids
    if len(set(selected)) != len(selected) or not set(selected) <= allowed:
        raise ValueError("Agent selected an unknown or duplicate finding")
    return selected


async def generate_suggestions(
    findings: list[Finding],
    *,
    authorize: Callable[[], None],
    config: AgentConfig | None = None,
    stage_factory=None,
) -> list[dict]:
    """Only validated evidence IDs and compatible action IDs can reach storage."""
    config = config if config is not None else AgentConfig()
    stage_factory = stage_factory or (lambda cls: cls(config=config, authorize=authorize))
    by_id = {finding.id: finding for finding in findings}
    # Keep prompt size bounded. Raw UTM strings and URLs remain in saved evidence;
    # the LLM selects from neutral observations and structured metric fields.
    neutral = [
        {
            "id": finding.id,
            "category": finding.category,
            "observation": finding.observation,
            "action_ids": finding.action_ids,
        }
        for finding in findings
    ]

    async def call(cls, data):
        result = await stage_factory(cls).arun(json.dumps(data, ensure_ascii=True))
        schema = cls.response_schema
        return schema.model_validate(result["structured_response"])

    async with asyncio.timeout(240):
        analysis = await call(MarketingAnalysisAgent, {"findings": neutral})
        selected = validate_selection(analysis, set(by_id))
        if not selected:
            return []
        review = await call(
            MarketingReviewAgent,
            {
                "findings": [f for f in neutral if f["id"] in selected],
                "selected_finding_ids": selected,
            },
        )
        reviewed = validate_selection(review, set(selected))
        if not reviewed:
            return []
        suggestions = await call(
            MarketingSuggestionAgent,
            {
                "findings": [f for f in neutral if f["id"] in reviewed],
                "strategies": {
                    key: {"title": title, "steps": steps} for key, (title, steps) in ACTIONS.items()
                },
            },
        )
        seen = set()
        rendered = []
        for choice in suggestions.suggestions:
            if choice.finding_id not in reviewed or choice.finding_id in seen:
                raise ValueError("Suggestion has an unreviewed or duplicate finding")
            finding = by_id[choice.finding_id]
            if choice.action_id not in finding.action_ids:
                raise ValueError("Suggestion action is not supported by its evidence")
            seen.add(finding.id)
            title, steps = ACTIONS[choice.action_id]
            rendered.append(
                {
                    "finding_id": finding.id,
                    "action_id": choice.action_id,
                    "title": title,
                    "observation": finding.observation,
                    "steps": steps,
                    "evidence": finding.evidence,
                    "category": finding.category,
                    "confidence": "descriptive",
                }
            )
        authorize()
        return rendered

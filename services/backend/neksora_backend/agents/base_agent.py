"""Shared analytics runtime, adapted from enterprise-rag-system/src/agents.

Prompts, lazy model creation and bounded execution live here. Concrete agents
must bind read-only analytics tools and implement authorization.
"""

import asyncio
import re
from abc import ABC, abstractmethod
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from langchain.agents import create_agent
from langchain.agents.middleware import ModelCallLimitMiddleware, ToolCallLimitMiddleware
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import BaseTool
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PROMPTS_DIRECTORY = Path(__file__).resolve().parent / "prompts"


class AgentConfig(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="BACKEND_AGENT_", extra="ignore", frozen=True)

    api_key: SecretStr = Field(
        default=SecretStr(""), repr=False,
        validation_alias=AliasChoices("BACKEND_AGENT_API_KEY", "OPENAI_API_KEY", "api_key"),
    )
    model: str = Field(default="gpt-4.1-mini", min_length=1, pattern=r"\S")
    max_output_tokens: int = Field(default=1024, ge=1, le=16384)
    timeout_seconds: float = Field(default=30, gt=0, le=120, allow_inf_nan=False)
    max_retries: int = Field(default=2, ge=0, le=3)
    max_input_characters: int = Field(default=16000, ge=1, le=64000)


class AgentRunSettings(BaseModel):
    model_config = ConfigDict(frozen=True)

    max_model_calls: int = Field(default=4, ge=1, le=10)
    max_tool_calls: int = Field(default=6, ge=1, le=20)
    timeout_seconds: float = Field(default=120, gt=0, le=300, allow_inf_nan=False)


class BaseAgent(ABC):
    """One instance per authorized request; no retained conversation or global client.

    Subclasses supply an analytics role prompt, authorization and read-only tools.
    Injected model clients belong to the caller. Default clients are closed per run.
    """

    response_schema: type[BaseModel] | None = None

    @property
    @abstractmethod
    def prompt_name(self) -> str:
        raise NotImplementedError

    def __init__(
        self,
        config: AgentConfig | None = None,
        *,
        settings: AgentRunSettings | None = None,
        llm: BaseChatModel | None = None,
    ):
        self.config = config if config is not None else AgentConfig()
        self.settings = settings if settings is not None else AgentRunSettings()
        self._llm = llm
        self.base_prompt = self.load_prompt("base_agent")
        if self.prompt_name == "base_agent":
            raise ValueError("Supply an analytics role prompt")
        self.role_prompt = self.load_prompt(self.prompt_name)

    @staticmethod
    def load_prompt(name: str) -> str:
        if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9_]*", name):
            raise ValueError("Invalid prompt name")
        root = PROMPTS_DIRECTORY.resolve()
        path = (root / f"{name}.md").resolve()
        if not path.is_relative_to(root):
            raise ValueError("Prompt must remain inside the prompts directory")
        text = path.read_text(encoding="utf-8").strip()
        if not text:
            raise ValueError("Prompt must not be empty")
        return text

    @abstractmethod
    def authorize(self) -> None:
        """Raise if the caller no longer has access to the bound analytics scope."""

    @abstractmethod
    def get_tools(self) -> Sequence[BaseTool]:
        """Return only governed, read-only analytics tools."""

    def build_messages(self, query: str) -> list:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Agent query must contain text")
        if len(query) > self.config.max_input_characters:
            raise ValueError("Agent query exceeds max_input_characters")
        return [
            SystemMessage(self.base_prompt),
            SystemMessage(self.role_prompt),
            HumanMessage(query.strip()),
        ]

    def create_runtime(self, model: BaseChatModel):
        from langchain.agents.structured_output import ToolStrategy

        return create_agent(
            model=model,
            tools=self.get_tools(),
            name=self.prompt_name,
            response_format=(
                ToolStrategy(
                    self.response_schema,
                    handle_errors="Return exactly one schema response with valid arguments.",
                ) if self.response_schema else None
            ),
            middleware=[
                ModelCallLimitMiddleware(
                    run_limit=self.settings.max_model_calls, exit_behavior="error"
                ),
                ToolCallLimitMiddleware(
                    run_limit=self.settings.max_tool_calls, exit_behavior="error"
                ),
            ],
        )

    async def arun(self, query: str) -> dict[str, Any]:
        """Return messages with tool evidence and provider usage; propagate failures.

        The async deadline includes model retries and tool execution. Cancellation
        propagates to the runtime. No error is converted into a successful insight.
        """
        self.authorize()
        messages = self.build_messages(query)
        model = self._llm
        owned = model is None
        if owned:
            if not self.config.api_key.get_secret_value():
                raise ValueError(
                    "Configure BACKEND_AGENT_API_KEY or OPENAI_API_KEY before running analytics agents"
                )
            from langchain_openai import ChatOpenAI

            model = ChatOpenAI(
                api_key=self.config.api_key,
                model=self.config.model,
                max_tokens=self.config.max_output_tokens,
                timeout=self.config.timeout_seconds,
                max_retries=self.config.max_retries,
            )
        try:
            async with asyncio.timeout(self.settings.timeout_seconds):
                result = await self.create_runtime(model).ainvoke(
                    {"messages": messages},
                    config={
                        "recursion_limit": (
                            2 * self.settings.max_model_calls + self.settings.max_tool_calls + 10
                        )
                    },
                )
                self.authorize()
                return result
        finally:
            if owned:
                try:
                    await model.root_async_client.close()
                finally:
                    model.root_client.close()

    def run(self, query: str) -> dict[str, Any]:
        """CLI/worker entry point; async applications must await arun()."""
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return asyncio.run(self.arun(query))
        raise RuntimeError("Use await agent.arun() inside an async application")

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..analytics import Window

ReportKind = Literal["daily", "weekly", "monthly"]
ShortText = Annotated[str, Field(min_length=1, max_length=256)]


class MarketingSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = True
    timezone: str = Field(default="Asia/Kolkata", max_length=100)
    conversion_events: list[ShortText] = Field(default_factory=list, max_length=20)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value):
        return Window.valid_timezone(value)

    @field_validator("conversion_events")
    @classmethod
    def valid_events(cls, values):
        if any(not value.strip() for value in values):
            raise ValueError("Conversion event names must contain text")
        return list(dict.fromkeys(values))


class Period(BaseModel):
    kind: ReportKind
    start: datetime
    end: datetime
    timezone: str


class Finding(BaseModel):
    id: str
    category: Literal["traffic", "utm", "conversion", "landing_page", "measurement", "events"]
    observation: str
    evidence: dict
    action_ids: list[str]


class Selection(BaseModel):
    """Models select server-computed findings; they cannot invent measured facts."""

    model_config = ConfigDict(extra="forbid")

    finding_ids: list[str] = Field(max_length=8)


class SuggestionChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finding_id: str
    action_id: str


class Suggestions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    suggestions: list[SuggestionChoice] = Field(max_length=5)

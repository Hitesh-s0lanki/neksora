from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Role = Literal["owner", "admin", "member"]
Name = str


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class OrganizationCreate(Input):
    name: str = Field(min_length=1, max_length=100)


class MembershipWrite(Input):
    user_id: str = Field(pattern=r"^user_[a-zA-Z0-9]+$", max_length=128)
    role: Role = "member"


class RoleUpdate(Input):
    role: Role


class ProjectWrite(Input):
    name: str = Field(min_length=1, max_length=100)
    environment: Literal["test", "production"] = "test"
    allowed_origins: list[str] = Field(min_length=1, max_length=50)
    allow_identified: bool = False
    allow_user_email: bool = False
    events_per_minute: int = Field(default=6000, ge=1, le=1_000_000)
    enabled: bool = True

    @model_validator(mode="after")
    def email_policy(self):
        if self.allow_user_email and not self.allow_identified:
            raise ValueError("Email collection requires identified collection")
        return self

    @field_validator("allowed_origins")
    @classmethod
    def valid_origins(cls, origins: list[str]) -> list[str]:
        for origin in origins:
            p = urlsplit(origin)
            try:
                port = p.port
            except ValueError:
                raise ValueError("Invalid origin port") from None
            if (
                len(origin) > 2048
                or p.scheme not in ("http", "https")
                or not p.hostname
                or p.username
                or p.password
                or p.path
                or p.query
                or p.fragment
                or any(c.isspace() for c in origin)
                or port == 0
            ):
                raise ValueError("Use exact HTTP(S) origins without paths or trailing slashes")
        return list(dict.fromkeys(origins))


class KeyCreate(Input):
    name: str = Field(default="Collection key", min_length=1, max_length=100)

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="BACKEND_", extra="ignore")

    database_url: str
    clerk_secret_key: str = Field(default="", repr=False)
    clerk_issuer: str
    authorized_parties: list[str] = Field(min_length=1)
    clickhouse_url: str | None = None
    clickhouse_database: str = Field(default="neksora", pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
    clickhouse_user: str = "default"
    clickhouse_password: str = Field(default="", repr=False)
    clickhouse_ca_file: str | None = None
    clickhouse_timeout_seconds: int = Field(default=15, ge=1, le=60)
    export_dir: Path = Path(__file__).resolve().parents[3] / "data" / "exports"
    requests_per_minute: int = Field(default=240, ge=1, le=10000)
    pool_size: int = Field(default=10, ge=1, le=100)
    marketing_scheduler_enabled: bool = True

    @field_validator("clerk_issuer")
    @classmethod
    def valid_issuer(cls, value: str) -> str:
        from urllib.parse import urlsplit

        parts = urlsplit(value)
        if parts.scheme != "https" or not parts.netloc or parts.path not in ("", "/"):
            raise ValueError("Use the HTTPS Clerk frontend API origin")
        if parts.query or parts.fragment or parts.username:
            raise ValueError("Invalid Clerk issuer")
        return value.rstrip("/")

    @field_validator("clickhouse_url")
    @classmethod
    def valid_clickhouse_url(cls, value: str | None) -> str | None:
        from urllib.parse import urlsplit

        if value is None:
            return value
        parts = urlsplit(value)
        if (
            parts.scheme != "https"
            or not parts.hostname
            or parts.username
            or parts.password
            or parts.query
            or parts.fragment
            or parts.path not in ("", "/")
        ):
            raise ValueError("Use a ClickHouse HTTPS origin without credentials, path or query")
        try:
            parts.port
        except ValueError:
            raise ValueError("Invalid ClickHouse HTTPS port") from None
        return value.rstrip("/")


@lru_cache
def get_settings() -> Settings:
    return Settings()

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration. Every value can be overridden with an env var (prefix HG_) or backend/.env."""

    model_config = SettingsConfigDict(env_prefix="HG_", env_file=".env", extra="ignore")

    # SQLite keeps the MVP zero-setup; point this at PostgreSQL for deployment,
    # e.g. postgresql+psycopg://user:pass@host/humanguard
    database_url: str = "sqlite:///./humanguard.db"

    # Comma-separated list of frontend origins allowed by CORS.
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    session_ttl_seconds: int = 600
    challenge_ttl_seconds: int = 45

    # Rate limits (requests per minute)
    create_session_per_minute: int = 12
    session_requests_per_minute: int = 120

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

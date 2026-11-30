from functools import lru_cache

from pydantic import field_validator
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

    # ── Human review ──────────────────────────────────────────────
    # Secret that reviewers (examiners) enter to record a review decision.
    # Separate from session keys so a candidate can never review their own session.
    # Empty = reviewer endpoints disabled.
    reviewer_key: str = ""
    reviewer_requests_per_minute: int = 60

    # ── Data retention ────────────────────────────────────────────
    # Sessions older than this are deleted with all their records (0 = keep forever).
    # Sessions with a pending human review are kept until the review is done.
    retention_days: int = 30
    retention_interval_minutes: int = 60
    retention_scheduler: bool = True

    # ── Optional LLM (Gemini) ─────────────────────────────────────
    # Empty key = LLM off; the agent then uses its deterministic rules only.
    # The key stays on the server — it is never sent to the browser.
    gemini_api_key: str = ""
    # Flash-Lite: measured 1.4–2.9 s with complete JSON on 2026-12-01, while 3.6-flash
    # returned 503 "high demand" / timeouts. The fallback is tried only on overload/timeouts.
    llm_model: str = "gemini-3.5-flash-lite"
    llm_fallback_model: str = "gemini-3.6-flash"
    llm_timeout_s: float = 8.0
    # Let the LLM choose among the rule-permitted next actions.
    llm_planner: bool = True
    # Let the LLM write the decision explanation (status always comes from the policy engine).
    llm_explanations: bool = True

    @field_validator("gemini_api_key", "reviewer_key")
    @classmethod
    def strip_pasted_secret(cls, v: str) -> str:
        """Dashboard copy-paste often adds spaces, line breaks or quotes; HTTP headers reject them."""
        return v.strip().strip('"').strip("'").strip()

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, v: str) -> str:
        """Hosting providers hand out postgres:// or postgresql:// URLs; SQLAlchemy needs the driver named."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

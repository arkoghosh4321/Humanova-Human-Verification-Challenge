from collections.abc import Iterator
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def _make_engine(url: str):
    kwargs: dict = {"pool_pre_ping": True}
    if url.startswith("sqlite"):
        # FastAPI may touch a session from a different worker thread.
        kwargs["connect_args"] = {"check_same_thread": False}
    return create_engine(url, **kwargs)


engine = _make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


BACKEND_DIR = Path(__file__).resolve().parents[2]
BASELINE_REVISION = "0001_baseline"


def alembic_config(url: str | None = None) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "database" / "migrations"))
    cfg.attributes["configure_logger"] = False  # keep the server's logging intact
    if url:
        cfg.attributes["url"] = url
    return cfg


def init_db(url: str | None = None) -> None:
    """Bring the database schema up to date by applying pending migrations.

    Databases created before migrations existed (tables made directly by the
    old create_all startup) are first marked as being at the baseline, so their
    data is kept and only the newer migrations run.
    """
    url = url or get_settings().database_url
    cfg = alembic_config(url)
    eng = engine if url == get_settings().database_url else _make_engine(url)
    tables = set(inspect(eng).get_table_names())
    if "alembic_version" not in tables and "verification_sessions" in tables:
        command.stamp(cfg, BASELINE_REVISION)
    command.upgrade(cfg, "head")


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

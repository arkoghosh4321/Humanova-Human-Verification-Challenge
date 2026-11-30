"""Migrations: the schema they build must match the models, and old databases must upgrade without data loss."""

import tempfile
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text

from app.database import models  # noqa: F401
from app.database.connection import BASELINE_REVISION, Base, alembic_config, init_db


def temp_url() -> str:
    return f"sqlite:///{Path(tempfile.mkdtemp()) / 'm.db'}".replace("\\", "/")


def test_migrations_match_models():
    url = temp_url()
    command.upgrade(alembic_config(url), "head")
    with create_engine(url).connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
    assert diff == [], f"models.py and migrations disagree — create a migration: {diff}"


def test_legacy_database_upgrades_and_keeps_data():
    """A database made by the old create_all startup (no alembic_version) is stamped and upgraded in place."""
    url = temp_url()
    cfg = alembic_config(url)
    command.upgrade(cfg, BASELINE_REVISION)
    eng = create_engine(url)
    with eng.begin() as conn:
        conn.execute(text("DROP TABLE alembic_version"))  # now indistinguishable from a pre-migrations database
        conn.execute(text(
            "INSERT INTO verification_sessions (id, status, nonce_hash, retry_count, created_at, expires_at) "
            "VALUES ('11111111-1111-1111-1111-111111111111', 'decided', 'h', 0, '2026-11-30 10:00:00', '2026-11-30 10:10:00')"
        ))
        conn.execute(text(
            "INSERT INTO verification_results (id, session_id, challenge_score, face_quality_score, risk_score, final_status, explanation, created_at) "
            "VALUES ('r1', '11111111-1111-1111-1111-111111111111', 0.5, 0.9, 60, 'ESCALATE', '{}', '2026-11-30 10:05:00')"
        ))

    init_db(url)

    with eng.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == "0002_review_retention"
        row = conn.execute(text("SELECT status, review_status, review_reason FROM verification_sessions")).one()
    assert row.status == "decided"                      # old data kept
    assert row.review_status == "pending"               # data step: existing ESCALATE needs review
    assert "ESCALATE" in row.review_reason
    assert "retention_runs" in inspect(eng).get_table_names()


def test_init_db_is_idempotent():
    url = temp_url()
    init_db(url)
    init_db(url)  # second start: nothing pending, nothing breaks
    with create_engine(url).connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM alembic_version")).scalar() == 1

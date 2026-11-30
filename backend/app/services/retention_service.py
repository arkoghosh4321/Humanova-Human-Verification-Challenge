"""Data retention: delete whole sessions once they are older than the policy allows.

A session is deleted with everything that belongs to it (challenges, results,
verdict, monitoring record and audit events). Sessions whose human review is
still pending, or whose monitoring is still running, are kept. Each run leaves
a RetentionRun row containing counts only.
"""

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.connection import SessionLocal
from app.database.models import (
    AuditEvent, Challenge, ChallengeResult, MonitoringSession, RetentionRun, VerificationResult, VerificationSession,
)
from app.security.nonce import as_utc, utcnow

log = logging.getLogger("humanguard.retention")
CHUNK = 400  # stay well under SQLite's bound-parameter limit


def purge(db: Session, *, days: int, now: datetime | None = None, trigger: str = "schedule") -> RetentionRun | None:
    if days <= 0:
        return None
    now = now or utcnow()
    cutoff = now - timedelta(days=days)
    old = db.execute(
        select(VerificationSession.id, VerificationSession.review_status, VerificationSession.status)
        .where(VerificationSession.created_at < cutoff)
    ).all()
    kept = [r.id for r in old if r.review_status == "pending" or r.status == "monitoring"]
    doomed = [r.id for r in old if r.id not in set(kept)]

    for i in range(0, len(doomed), CHUNK):
        ids = doomed[i:i + CHUNK]
        challenge_ids = select(Challenge.id).where(Challenge.session_id.in_(ids))
        db.execute(delete(ChallengeResult).where(ChallengeResult.challenge_id.in_(challenge_ids)))
        db.execute(delete(Challenge).where(Challenge.session_id.in_(ids)))
        db.execute(delete(AuditEvent).where(AuditEvent.session_id.in_(ids)))
        db.execute(delete(VerificationResult).where(VerificationResult.session_id.in_(ids)))
        db.execute(delete(MonitoringSession).where(MonitoringSession.session_id.in_(ids)))
        db.execute(delete(VerificationSession).where(VerificationSession.id.in_(ids)))

    run = RetentionRun(retention_days=days, cutoff=cutoff, sessions_deleted=len(doomed), kept_for_review=len(kept), trigger=trigger)
    db.add(run)
    db.commit()
    if doomed or kept:
        log.info("Retention: deleted %d session(s) older than %d days; kept %d pending review", len(doomed), days, len(kept))
    return run


def run_summary(run: RetentionRun) -> dict:
    return {
        "ran_at": as_utc(run.ran_at).isoformat(),
        "trigger": run.trigger,
        "retention_days": run.retention_days,
        "cutoff": as_utc(run.cutoff).isoformat(),
        "sessions_deleted": run.sessions_deleted,
        "kept_for_review": run.kept_for_review,
    }


def recent_runs(db: Session, limit: int = 10) -> list[dict]:
    rows = db.execute(select(RetentionRun).order_by(RetentionRun.ran_at.desc()).limit(limit)).scalars().all()
    return [run_summary(r) for r in rows]


def _scheduled_purge() -> None:
    with SessionLocal() as db:
        purge(db, days=get_settings().retention_days)


async def retention_loop() -> None:
    """Background task started with the server: purge now, then every interval."""
    interval = max(1, get_settings().retention_interval_minutes) * 60
    while True:
        try:
            await asyncio.to_thread(_scheduled_purge)
        except Exception:  # never let a cleanup failure take the server down
            log.exception("Retention run failed")
        await asyncio.sleep(interval)

"""Human review of sessions the system could not clear on its own.

The review is stored next to the system's verdict and never overwrites it:
reports show both what the rules decided and what a person concluded.
"""

from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import AuditEvent, VerificationSession
from app.security.nonce import as_utc, utcnow

REVIEW_DECISIONS = ("cleared", "confirmed")


def mark_review_pending(session: VerificationSession, reason: str) -> None:
    """Require a human review. Called on an ESCALATE verdict or FLAGGED monitoring."""
    if session.review_status == "pending":
        if session.review_reason and reason not in session.review_reason:
            session.review_reason = f"{session.review_reason}; {reason}"[:200]
        return
    if session.review_status in REVIEW_DECISIONS:
        # Already reviewed, but something new happened (e.g. flagged later): needs another look.
        reason = f"{reason} (after earlier review: {session.review_status})"
    session.review_status = "pending"
    session.review_reason = reason[:200]


def review_summary(session: VerificationSession) -> dict:
    return {
        "status": session.review_status,
        "reason": session.review_reason,
        "reviewed_by": session.reviewed_by,
        "reviewed_at": as_utc(session.reviewed_at).isoformat() if session.reviewed_at else None,
        "note": session.review_note,
    }


def retention_summary(session: VerificationSession) -> dict:
    days = get_settings().retention_days
    held = session.review_status == "pending"
    return {
        "retention_days": days,
        "delete_after": (as_utc(session.created_at) + timedelta(days=days)).isoformat() if days > 0 else None,
        "held_for_review": held,
    }


def record_review(db: Session, session: VerificationSession, *, decision: str, reviewer: str, note: str) -> dict:
    if session.result is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a decided session can be reviewed")
    if session.monitoring is not None and session.monitoring.state == "active":
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring is still running — review after it ends")
    session.review_status = decision
    session.reviewed_by = reviewer
    session.reviewed_at = utcnow()
    session.review_note = note or None
    db.add(AuditEvent(session_id=session.id, event_type="review_recorded", origin="server",
                      event_metadata={"decision": decision, "reviewer": reviewer}))
    db.commit()
    return review_summary(session)


def list_sessions(db: Session, review_status: str | None, limit: int) -> list[dict]:
    q = select(VerificationSession).order_by(VerificationSession.created_at.desc()).limit(limit)
    if review_status:
        q = q.where(VerificationSession.review_status == review_status)
    rows = db.execute(q).scalars().all()
    return [{
        "session_id": s.id,
        "created_at": as_utc(s.created_at).isoformat(),
        "session_status": s.status,
        "verdict": s.result.final_status if s.result else None,
        "monitoring_status": s.monitoring.status if s.monitoring else None,
        "review": review_summary(s),
    } for s in rows]

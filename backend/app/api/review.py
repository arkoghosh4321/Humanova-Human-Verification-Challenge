"""Reviewer endpoints — protected by the reviewer key (X-Reviewer-Key), not session keys."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Path, Query, status
from pydantic import BaseModel, Field, field_validator

from app.config import get_settings
from app.database.models import VerificationSession
from app.schemas.verification import VerificationReport
from app.security.authentication import DbDep
from app.security.reviewer import ReviewerDep
from app.services import retention_service, review_service, verification_service

router = APIRouter(prefix="/review", tags=["review"])


class ReviewIn(BaseModel):
    decision: Literal["cleared", "confirmed"]
    reviewer: str = Field(min_length=2, max_length=80)
    note: str = Field(default="", max_length=1000)

    @field_validator("reviewer", "note")
    @classmethod
    def tidy(cls, v: str) -> str:
        return " ".join(v.split())


def _session(db, session_id: str) -> VerificationSession:
    s = db.get(VerificationSession, session_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    return s


@router.get("/sessions")
def list_sessions(_: ReviewerDep, db: DbDep,
                  review_status: Literal["pending", "cleared", "confirmed", "not_required"] | None = Query(default=None, alias="status"),
                  limit: int = Query(default=50, ge=1, le=200)) -> list[dict]:
    """Sessions for the review queue, newest first (e.g. ?status=pending)."""
    return review_service.list_sessions(db, review_status, limit)


@router.get("/sessions/{session_id}", response_model=VerificationReport)
def get_session(_: ReviewerDep, db: DbDep, session_id: str = Path(min_length=36, max_length=36)) -> VerificationReport:
    return verification_service.build_report(_session(db, session_id))


@router.post("/sessions/{session_id}")
def submit_review(body: ReviewIn, _: ReviewerDep, db: DbDep, session_id: str = Path(min_length=36, max_length=36)) -> dict:
    """Record a human decision next to the system's verdict (which is never changed)."""
    return review_service.record_review(db, _session(db, session_id), decision=body.decision, reviewer=body.reviewer, note=body.note)


@router.get("/retention")
def retention_status(_: ReviewerDep, db: DbDep) -> dict:
    s = get_settings()
    return {"retention_days": s.retention_days, "interval_minutes": s.retention_interval_minutes,
            "recent_runs": retention_service.recent_runs(db)}


@router.post("/retention/run")
def run_retention(_: ReviewerDep, db: DbDep) -> dict:
    """Run the retention cleanup now instead of waiting for the schedule."""
    run = retention_service.purge(db, days=get_settings().retention_days, trigger="manual")
    if run is None:
        return {"skipped": "retention disabled (HG_RETENTION_DAYS=0)"}
    return retention_service.run_summary(run)

"""Persistent records, following the schema in the design doc (section 7).

No raw video, images or landmark arrays are stored — only compact evidence
summaries, which are still treated as sensitive.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.connection import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class VerificationSession(Base):
    __tablename__ = "verification_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # created → active → decided | expired
    status: Mapped[str] = mapped_column(String(20), default="created")
    # SHA-256 of the bearer credential handed to the client. The raw value is never stored.
    nonce_hash: Mapped[str] = mapped_column(String(64))
    retry_count: Mapped[int] = mapped_column(Integer, default=0)
    # Indexed: the retention job selects sessions by age.
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # ── Human review (never overwrites the system's verdict; stored alongside it) ──
    # not_required → pending (ESCALATE verdict or FLAGGED monitoring) → cleared | confirmed
    review_status: Mapped[str] = mapped_column(String(16), default="not_required", server_default="not_required", index=True)
    review_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_note: Mapped[str | None] = mapped_column(String(1000), nullable=True)

    challenges: Mapped[list["Challenge"]] = relationship(back_populates="session", order_by="Challenge.sequence_number")
    audit_events: Mapped[list["AuditEvent"]] = relationship(back_populates="session", order_by="AuditEvent.created_at")
    result: Mapped["VerificationResult | None"] = relationship(back_populates="session", uselist=False)
    monitoring: Mapped["MonitoringSession | None"] = relationship(back_populates="session", uselist=False)


class Challenge(Base):
    __tablename__ = "challenges"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("verification_sessions.id"), index=True)
    challenge_type: Mapped[str] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(String(16))
    parameters: Mapped[dict] = mapped_column(JSON, default=dict)
    sequence_number: Mapped[int] = mapped_column(Integer)
    # issued → answered | expired
    status: Mapped[str] = mapped_column(String(16), default="issued")
    # One-time value the client must echo back with its evidence (hash only).
    nonce_hash: Mapped[str] = mapped_column(String(64))
    rationale: Mapped[str] = mapped_column(String(300), default="")
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    session: Mapped[VerificationSession] = relationship(back_populates="challenges")
    result: Mapped["ChallengeResult | None"] = relationship(back_populates="challenge", uselist=False)


class ChallengeResult(Base):
    __tablename__ = "challenge_results"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    challenge_id: Mapped[str] = mapped_column(ForeignKey("challenges.id"), unique=True)
    passed: Mapped[bool] = mapped_column(Boolean)
    client_claimed_pass: Mapped[bool] = mapped_column(Boolean)
    response_duration_ms: Mapped[int] = mapped_column(Integer)
    quality_score: Mapped[float] = mapped_column(Float)
    failure_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    # Evidence was structurally implausible — treated as an integrity signal.
    integrity_violation: Mapped[bool] = mapped_column(Boolean, default=False)
    # Deciding metric ÷ threshold, and whether that pass was too close to call comfortably.
    margin: Mapped[float | None] = mapped_column(Float, nullable=True)
    marginal: Mapped[bool] = mapped_column(Boolean, default=False)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    # Anti-spoof summary for the frames sampled during this challenge (accepted ones only).
    spoof_summary: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    challenge: Mapped[Challenge] = relationship(back_populates="result")


class VerificationResult(Base):
    __tablename__ = "verification_results"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("verification_sessions.id"), unique=True)
    challenge_score: Mapped[float] = mapped_column(Float)
    face_quality_score: Mapped[float] = mapped_column(Float)
    spoof_model_output: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    temporal_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    risk_score: Mapped[float] = mapped_column(Float)
    final_status: Mapped[str] = mapped_column(String(20))
    explanation: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    session: Mapped[VerificationSession] = relationship(back_populates="result")


class MonitoringSession(Base):
    """Continuous monitoring that follows a PASS_CHECKS verification (exam / interview)."""

    __tablename__ = "monitoring_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("verification_sessions.id"), unique=True)
    # active → ended
    state: Mapped[str] = mapped_column(String(12), default="active")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Per-type counts of client-reported behaviours, and the server's assessment of them.
    counts: Mapped[dict] = mapped_column(JSON, default=dict)
    points: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(12), default="CLEAN")
    flagged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    session: Mapped[VerificationSession] = relationship(back_populates="monitoring")


class RetentionRun(Base):
    """One execution of the retention job. Holds counts only — no personal data."""

    __tablename__ = "retention_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    ran_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    retention_days: Mapped[int] = mapped_column(Integer)
    cutoff: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    sessions_deleted: Mapped[int] = mapped_column(Integer, default=0)
    # Old sessions kept because a human review is still pending.
    kept_for_review: Mapped[int] = mapped_column(Integer, default=0)
    trigger: Mapped[str] = mapped_column(String(16), default="schedule")  # schedule | manual


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("verification_sessions.id"), index=True)
    event_type: Mapped[str] = mapped_column(String(48))
    # "client" events are claims from the browser; "server" events are facts we recorded.
    origin: Mapped[str] = mapped_column(String(8), default="server")
    event_metadata: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    session: Mapped[VerificationSession] = relationship(back_populates="audit_events")

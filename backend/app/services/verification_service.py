from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.agent.graph import run_agent_step
from app.agent.tools import audit
from app.database.models import Challenge, ChallengeResult, VerificationSession
from app.engine.policy_engine import DEFAULT_POLICY
from app.schemas.challenge import EvidenceAck, EvidenceIn
from app.schemas.verification import AgentStepOut, ChallengeReport, DecisionOut, VerificationReport
from app.security.nonce import as_utc, utcnow, verify_secret
from app.security.validation import validate_evidence, validate_spoof_summary
from app.services.monitoring_service import summary as monitoring_summary
from app.services.review_service import retention_summary, review_summary

# Client clocks and network add jitter; allow this much beyond wall-clock time.
CLOCK_SKEW = timedelta(seconds=2)


def _require_open(session: VerificationSession) -> None:
    if session.status in ("decided", "monitoring", "monitored"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Session already decided")
    if session.status == "expired":
        raise HTTPException(status.HTTP_410_GONE, "Session expired")


def start_session(db: Session, session: VerificationSession) -> AgentStepOut:
    _require_open(session)
    if session.status == "created":
        session.status = "active"
        audit(db, session.id, "session_started")
        db.commit()
    return agent_step(db, session)


def agent_step(db: Session, session: VerificationSession, *, force_decision: bool = False) -> AgentStepOut:
    if session.result is not None:
        return AgentStepOut(action="decision", decision=DecisionOut(**session.result.explanation), trace=[])
    if session.status == "created":
        raise HTTPException(status.HTTP_409_CONFLICT, "Session not started")
    state = run_agent_step(db, session, force_decision=force_decision)
    trace = state.get("trace", [])
    if state.get("decision"):
        return AgentStepOut(action="decision", decision=DecisionOut(**state["decision"]), trace=trace)
    return AgentStepOut(action="challenge", challenge=state["challenge"], trace=trace)


def submit_evidence(db: Session, session: VerificationSession, body: EvidenceIn) -> EvidenceAck:
    _require_open(session)
    challenge = db.get(Challenge, body.challenge_id)

    if challenge is None or challenge.session_id != session.id:
        audit(db, session.id, "foreign_challenge", {"challenge_id": body.challenge_id})
        db.commit()
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Challenge not found for this session")
    if challenge.status != "issued":
        audit(db, session.id, "replay_rejected", {"challenge_id": challenge.id, "status": challenge.status})
        db.commit()
        raise HTTPException(status.HTTP_409_CONFLICT, "Challenge already answered or expired")
    if not verify_secret(body.challenge_nonce, challenge.nonce_hash):
        audit(db, session.id, "nonce_mismatch", {"challenge_id": challenge.id})
        db.commit()
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Challenge nonce mismatch")

    now = utcnow()
    if as_utc(challenge.expires_at) < now:
        challenge.status = "expired"
        audit(db, session.id, "challenge_expired", {"challenge_id": challenge.id})
        db.commit()
        raise HTTPException(status.HTTP_410_GONE, "Challenge expired")

    # Active time reported by the client can never exceed real time since issue.
    elapsed_ms = (now - as_utc(challenge.issued_at) + CLOCK_SKEW).total_seconds() * 1000
    if body.duration_ms > elapsed_ms:
        verdict_passed, reason, violation, margin, marginal = False, f"Reported {body.duration_ms} ms of activity, but only {int(elapsed_ms)} ms elapsed since issue", True, None, False
    else:
        v = validate_evidence(challenge.challenge_type, challenge.parameters, body.evidence, body.duration_ms, DEFAULT_POLICY)
        verdict_passed, reason, violation, margin, marginal = v.passed, v.reason, v.integrity_violation, v.margin, v.marginal

    spoof = validate_spoof_summary(body.spoof, body.duration_ms, DEFAULT_POLICY)
    if spoof.integrity_violation:
        violation, verdict_passed = True, False
        reason = f"Implausible anti-spoof evidence: {spoof.note}"
    if challenge.challenge_type == "spoof_scan" and not violation and (not spoof.accepted or body.spoof.frames < DEFAULT_POLICY.min_spoof_frames // 2):  # type: ignore[union-attr]
        verdict_passed = False
        reason = f"Texture scan collected too few usable frames ({spoof.note or f'{body.spoof.frames} frames'})"  # type: ignore[union-attr]

    db.add(ChallengeResult(
        challenge_id=challenge.id,
        passed=verdict_passed,
        client_claimed_pass=body.client_passed,
        response_duration_ms=body.duration_ms,
        quality_score=body.quality_score,
        failure_reason=reason,
        integrity_violation=violation,
        margin=margin,
        marginal=marginal,
        evidence=body.evidence,
        spoof_summary=body.spoof.model_dump() if spoof.accepted and body.spoof else None,
    ))
    challenge.status = "answered"
    audit(db, session.id, "evidence_received", {"challenge_id": challenge.id, "passed": verdict_passed, "violation": violation})
    db.commit()
    return EvidenceAck(
        challenge_id=challenge.id, challenge_type=challenge.challenge_type, accepted=not violation,
        passed=verdict_passed, reason=reason, integrity_violation=violation, marginal=marginal,
        spoof_accepted=spoof.accepted, spoof_note=spoof.note,
    )


def build_report(session: VerificationSession) -> VerificationReport:
    counts: dict[str, int] = {}
    for e in session.audit_events:
        counts[e.event_type] = counts.get(e.event_type, 0) + 1
    return VerificationReport(
        session_id=session.id,
        session_status=session.status,
        created_at=as_utc(session.created_at),
        completed_at=as_utc(session.completed_at) if session.completed_at else None,
        decision=DecisionOut(**session.result.explanation) if session.result else None,
        challenges=[ChallengeReport(
            sequence_number=c.sequence_number,
            type=c.challenge_type,
            category=c.category,
            purpose=c.parameters.get("purpose", "required"),
            rationale=c.rationale,
            status=c.status,
            passed=c.result.passed if c.result else None,
            duration_ms=c.result.response_duration_ms if c.result else None,
            quality_score=c.result.quality_score if c.result else None,
            failure_reason=c.result.failure_reason if c.result else None,
            evidence=c.result.evidence if c.result else None,
            spoof=c.result.spoof_summary if c.result else None,
        ) for c in session.challenges],
        event_counts=counts,
        monitoring=monitoring_summary(session),
        review=review_summary(session),
        retention=retention_summary(session),
    )

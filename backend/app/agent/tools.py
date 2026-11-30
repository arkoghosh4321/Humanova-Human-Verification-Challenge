"""The agent's tools. Each is a plain, deterministic function over the database —
the agent can only affect the world through these."""

import secrets
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import AuditEvent, Challenge, VerificationResult, VerificationSession
from app.engine.decision_engine import Decision, DecisionInput, ResultRecord, decide
from app.engine.policy_engine import CATEGORY_OF, TYPES_BY_CATEGORY, Policy
from app.engine.risk_engine import challenge_score, quality_score, risk_score
from app.security.nonce import as_utc, generate_secret, hash_secret, utcnow

INTEGRITY_EVENT_TYPES = ("nonce_mismatch", "replay_rejected", "foreign_challenge")
DEFAULT_TIMEOUT_MS = 8000


def audit(db: Session, session_id: str, event_type: str, metadata: dict | None = None, origin: str = "server") -> None:
    db.add(AuditEvent(session_id=session_id, event_type=event_type, origin=origin, event_metadata=metadata or {}))


# ── get_session_history ───────────────────────────────────────
def get_session_history(db: Session, session: VerificationSession) -> dict:
    results, outstanding = [], None
    now = utcnow()
    for c in session.challenges:
        if c.status == "issued":
            if as_utc(c.expires_at) < now:
                c.status = "expired"
                audit(db, session.id, "challenge_expired", {"challenge_id": c.id, "type": c.challenge_type})
            else:
                outstanding = c
        if c.result is not None:
            r = c.result
            results.append({
                "sequence_number": c.sequence_number,
                "type": c.challenge_type,
                "category": c.category,
                "purpose": c.parameters.get("purpose", "required"),
                "passed": r.passed,
                "quality": r.quality_score,
                "margin": r.margin,
                "marginal": r.marginal,
                "integrity_violation": r.integrity_violation,
                "failure_reason": r.failure_reason,
            })
        elif c.status == "expired":
            # An unanswered, expired challenge counts as a failed attempt with no quality signal.
            results.append({
                "sequence_number": c.sequence_number, "type": c.challenge_type, "category": c.category,
                "purpose": c.parameters.get("purpose", "required"), "passed": False, "quality": 0.0,
                "margin": None, "marginal": False, "integrity_violation": False,
                "failure_reason": "Challenge expired without a response",
            })
    db.flush()
    counts = dict(db.execute(
        select(AuditEvent.event_type, func.count()).where(AuditEvent.session_id == session.id).group_by(AuditEvent.event_type)
    ).all())
    return {"results": results, "outstanding": outstanding, "event_counts": counts}


# ── analyze_face ──────────────────────────────────────────────
def analyze_face(results: list[dict]) -> dict:
    """Aggregate capture-quality signals from evidence already submitted."""
    q = [r["quality"] for r in results if r["quality"] > 0]
    return {"mean_quality": round(sum(q) / len(q), 3) if q else None, "last_quality": q[-1] if q else None}


# ── analyze_spoof ─────────────────────────────────────────────
def analyze_spoof(policy: Policy) -> dict:
    if not policy.spoof_model_available:
        return {"available": False, "reason": "No anti-spoofing model deployed (Milestone 4)"}
    return {"available": True, "status": "pending_client_inference"}


# ── generate_challenge ────────────────────────────────────────
def generate_challenge(
    db: Session,
    session: VerificationSession,
    policy: Policy,
    *,
    category: str,
    purpose: str,
    rationale: str,
    exclude_types: list[str] | None = None,
    guidance: str | None = None,
) -> tuple[Challenge, str]:
    pool = [t for t in TYPES_BY_CATEGORY[category] if t not in (exclude_types or [])] or TYPES_BY_CATEGORY[category]
    ctype = secrets.choice(pool)
    params: dict = {"purpose": purpose, "timeout_ms": DEFAULT_TIMEOUT_MS}
    if guidance:
        params["guidance"] = guidance
    if ctype == "follow_dot":
        # Server-generated random path: the client cannot know it in advance.
        side = secrets.choice((-1, 1))
        amp = lambda: round(0.6 + 0.4 * secrets.randbelow(1000) / 1000, 3)  # noqa: E731
        params["waypoints"] = [0, side * amp(), -side * amp(), side * amp()]
        params["segment_ms"] = policy.follow_dot_segment_ms
        params["timeout_ms"] = 3 * policy.follow_dot_segment_ms + 400 + 1500

    nonce = generate_secret()
    seq = len(session.challenges) + 1
    challenge = Challenge(
        session_id=session.id,
        challenge_type=ctype,
        category=CATEGORY_OF[ctype],
        parameters=params,
        sequence_number=seq,
        nonce_hash=hash_secret(nonce),
        rationale=rationale[:300],
        expires_at=utcnow() + timedelta(seconds=get_settings().challenge_ttl_seconds),
    )
    db.add(challenge)
    if purpose == "retry":
        session.retry_count += 1
    db.flush()
    db.refresh(session)
    audit(db, session.id, "challenge_issued", {"challenge_id": challenge.id, "type": ctype, "purpose": purpose})
    return challenge, nonce


def serialize_challenge(c: Challenge, nonce: str | None) -> dict:
    return {
        "id": c.id,
        "type": c.challenge_type,
        "category": c.category,
        "sequence_number": c.sequence_number,
        "timeout_ms": c.parameters.get("timeout_ms", DEFAULT_TIMEOUT_MS),
        "params": {k: v for k, v in c.parameters.items() if k != "timeout_ms"},
        "nonce": nonce,
        "rationale": c.rationale,
        "expires_at": as_utc(c.expires_at),
    }


# ── submit_for_decision ───────────────────────────────────────
def build_decision_input(session: VerificationSession, history: dict, policy: Policy) -> DecisionInput:
    counts = history["event_counts"]
    mismatches = sum(1 for c in session.challenges if c.result and c.result.client_claimed_pass and not c.result.passed and not c.result.integrity_violation)
    return DecisionInput(
        policy=policy,
        results=[ResultRecord(
            challenge_type=r["type"], category=r["category"], passed=r["passed"], quality=r["quality"],
            marginal=r["marginal"], integrity_violation=r["integrity_violation"], failure_reason=r["failure_reason"], margin=r["margin"],
        ) for r in history["results"]],
        retries_used=session.retry_count,
        session_expired=session.status == "expired",
        integrity_events=sum(counts.get(t, 0) for t in INTEGRITY_EVENT_TYPES),
        multi_face_events=counts.get("multiple_faces", 0),
        claim_mismatches=mismatches,
        spoof_output=None,
    )


def submit_for_decision(inp: DecisionInput) -> Decision:
    return decide(inp)


def record_decision(db: Session, session: VerificationSession, inp: DecisionInput, decision: Decision, explanation: str, policy: Policy) -> dict:
    now = utcnow()
    payload = {
        "status": decision.status,
        "risk_score": risk_score(inp),
        "challenge_score": challenge_score(inp),
        "face_quality_score": quality_score(inp),
        "satisfied": decision.satisfied,
        "missing": decision.missing,
        "rules": [{"rule": r.rule, "title": r.title, "outcome": r.outcome, "detail": r.detail} for r in decision.rules],
        "explanation": explanation,
        "policy_version": policy.version,
        "decided_at": now.isoformat(),
    }
    db.add(VerificationResult(
        session_id=session.id,
        challenge_score=payload["challenge_score"],
        face_quality_score=payload["face_quality_score"],
        spoof_model_output=inp.spoof_output,
        temporal_score=None,
        risk_score=payload["risk_score"],
        final_status=decision.status,
        explanation=payload,
    ))
    if session.status != "expired":
        session.status = "decided"
    session.completed_at = now
    for c in session.challenges:
        if c.status == "issued":
            c.status = "expired"
    audit(db, session.id, "decision_recorded", {"status": decision.status})
    return payload

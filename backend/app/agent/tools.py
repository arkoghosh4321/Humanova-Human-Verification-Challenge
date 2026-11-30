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
from app.services.review_service import mark_review_pending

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
def aggregate_spoof(session: VerificationSession) -> dict | None:
    """Frame-weighted combination of every accepted per-challenge anti-spoof summary."""
    rows = [c.result.spoof_summary for c in session.challenges if c.result and c.result.spoof_summary]
    frames = sum(r["frames"] for r in rows)
    if not frames:
        return None
    mean_real = sum(r["mean_real"] * r["frames"] for r in rows) / frames
    return {
        "model": rows[0]["model"],
        "frames": frames,
        "attack_score": round(1 - mean_real, 4),
        "attack_frame_ratio": round(sum(r["attack_ratio"] * r["frames"] for r in rows) / frames, 4),
        "min_real": round(min(r["min_real"] for r in rows), 4),
        "challenges_sampled": len(rows),
    }


def analyze_spoof(session: VerificationSession, policy: Policy) -> dict:
    """Assess the anti-spoof evidence gathered so far and whether more is needed."""
    if not policy.spoof_model_available:
        return {"available": False, "state": "unavailable", "reason": "No anti-spoofing model deployed"}
    agg = aggregate_spoof(session)
    scans = sum(1 for c in session.challenges if c.challenge_type == "spoof_scan")
    base = {"available": True, "scans_used": scans, "summary": agg}
    if agg is None or agg["frames"] < policy.min_spoof_frames:
        return {**base, "state": "insufficient", "frames": agg["frames"] if agg else 0}
    s = agg["attack_score"]
    if s >= policy.spoof_strong_attack:
        return {**base, "state": "strong_attack", "frames": agg["frames"]}
    if s >= policy.spoof_attack_threshold:
        return {**base, "state": "attack", "frames": agg["frames"]}
    if s >= policy.spoof_uncertain_low:
        return {**base, "state": "uncertain", "frames": agg["frames"]}
    return {**base, "state": "clear", "frames": agg["frames"]}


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
    challenge_type: str | None = None,
    ttl_seconds: int | None = None,
    timeout_ms: int | None = None,
) -> tuple[Challenge, str]:
    pool = [t for t in TYPES_BY_CATEGORY[category] if t not in (exclude_types or [])] or TYPES_BY_CATEGORY[category]
    # A planner-chosen type is honoured only if it is in the permitted pool.
    ctype = challenge_type if challenge_type in pool else secrets.choice(pool)
    params: dict = {"purpose": purpose, "timeout_ms": DEFAULT_TIMEOUT_MS}
    if guidance:
        params["guidance"] = guidance
    if ctype == "speak_digits":
        params["digits"] = "".join(secrets.choice("0123456789") for _ in range(policy.speak_digits_count))
        params["timeout_ms"] = policy.speak_digits_timeout_ms
    if ctype == "spoof_scan":
        params["duration_ms"] = policy.spoof_scan_ms
        # The client keeps scanning until it has enough frames; allow up to 3× the nominal time.
        params["timeout_ms"] = policy.spoof_scan_ms * 3
    if ctype == "follow_dot":
        # Server-generated random path: the client cannot know it in advance.
        side = secrets.choice((-1, 1))
        amp = lambda: round(0.6 + 0.4 * secrets.randbelow(1000) / 1000, 3)  # noqa: E731
        params["waypoints"] = [0, side * amp(), -side * amp(), side * amp()]
        params["segment_ms"] = policy.follow_dot_segment_ms
        params["timeout_ms"] = 3 * policy.follow_dot_segment_ms + 400 + 1500
    if timeout_ms is not None:
        params["timeout_ms"] = timeout_ms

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
        expires_at=utcnow() + timedelta(seconds=ttl_seconds or get_settings().challenge_ttl_seconds),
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
        spoof_output=aggregate_spoof(session),
    )


def submit_for_decision(inp: DecisionInput) -> Decision:
    return decide(inp)


def record_decision(
    db: Session, session: VerificationSession, inp: DecisionInput, decision: Decision, explanation: str, policy: Policy,
    *, template: str | None = None, source: str = "template", model: str | None = None,
) -> dict:
    now = utcnow()
    payload = {
        "status": decision.status,
        "risk_score": risk_score(inp),
        "challenge_score": challenge_score(inp),
        "face_quality_score": quality_score(inp),
        "satisfied": decision.satisfied,
        "missing": decision.missing,
        "spoof": inp.spoof_output,
        "rules": [{"rule": r.rule, "title": r.title, "outcome": r.outcome, "detail": r.detail} for r in decision.rules],
        "explanation": explanation,
        # Provenance: who wrote the text, and the deterministic version kept for audit.
        "explanation_source": source,
        "explanation_template": template or explanation,
        "explanation_model": model,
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
    if decision.status == "ESCALATE":
        mark_review_pending(session, "Verification verdict ESCALATE")
    if session.status != "expired":
        session.status = "decided"
    session.completed_at = now
    for c in session.challenges:
        if c.status == "issued":
            c.status = "expired"
    audit(db, session.id, "decision_recorded", {"status": decision.status})
    return payload

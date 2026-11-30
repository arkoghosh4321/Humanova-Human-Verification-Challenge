from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.agent.tools import audit, generate_challenge, serialize_challenge
from app.database.models import Challenge, ChallengeResult, MonitoringSession, VerificationSession
from app.engine.policy_engine import DEFAULT_POLICY
from app.engine.proctor_policy import EVENT_RULES, FLAG_ON_REPEAT, assess
from app.schemas.challenge import EvidenceIn
from app.schemas.monitoring import MonitorStatus, ProctorEventIn
from app.security.nonce import as_utc, utcnow, verify_secret
from app.security.validation import validate_evidence
from app.services.review_service import mark_review_pending


def _status(session: VerificationSession, m: MonitoringSession, **action) -> MonitorStatus:
    return MonitorStatus(
        state=m.state,  # type: ignore[arg-type]
        status=m.status,  # type: ignore[arg-type]
        points=m.points,
        flag_points=DEFAULT_POLICY.proctor_flag_points,
        counts=m.counts or {},
        started_at=as_utc(m.started_at),
        ended_at=as_utc(m.ended_at) if m.ended_at else None,
        expires_at=as_utc(session.expires_at),
        **action,
    )


def start(db: Session, session: VerificationSession) -> MonitorStatus:
    """Monitoring is only available to a session the policy engine passed."""
    if session.monitoring is not None:
        return _status(session, session.monitoring)
    if session.result is None or session.result.final_status != "PASS_CHECKS":
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring requires a PASS_CHECKS verification")
    if session.status == "expired":
        raise HTTPException(status.HTTP_410_GONE, "Session expired")
    m = MonitoringSession(session_id=session.id, counts={})
    db.add(m)
    session.status = "monitoring"
    # An exam outlasts the short verification window; the credential lives as long as monitoring may.
    session.expires_at = utcnow() + timedelta(minutes=DEFAULT_POLICY.monitor_max_minutes)
    audit(db, session.id, "monitoring_started")
    db.commit()
    db.refresh(session)
    return _status(session, m)


def _require_active(session: VerificationSession) -> MonitoringSession:
    m = session.monitoring
    if m is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring not started")
    if m.state != "active" or session.status != "monitoring":
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring has ended")
    return m


def _elapsed_ms(m: MonitoringSession) -> int:
    return int((utcnow() - as_utc(m.started_at)).total_seconds() * 1000)


def _apply_event(db: Session, session: VerificationSession, m: MonitoringSession, kind: str, *,
                 at_ms: int, duration_ms: int, detail: str, origin: str) -> dict:
    """Count one behaviour, rescore, audit it, and decide the action. Caller commits."""
    counts = dict(m.counts or {})
    counts[kind] = counts.get(kind, 0) + 1
    was_flagged = m.status == "FLAGGED"
    a = assess(counts, DEFAULT_POLICY.proctor_flag_points)
    m.counts, m.points, m.status = counts, a.points, a.status
    audit(db, session.id, f"proctor_{kind}", {"at_ms": at_ms, "duration_ms": duration_ms, "detail": detail}, origin=origin)

    points, severity, message = EVENT_RULES[kind]
    action = "ok" if points == 0 else "warn"
    if a.status == "FLAGGED" and not was_flagged:
        m.flagged_at = utcnow()
        mark_review_pending(session, "Exam monitoring FLAGGED")
        action = "flag"
        message = f"{message} This session has been flagged for review."
        audit(db, session.id, "monitoring_flagged", {"points": a.points})
    return {"action": action, "severity": severity, "message": message}


# ── Surprise live checks ──────────────────────────────────────
def _spot_checks(session: VerificationSession) -> list[Challenge]:
    return [c for c in session.challenges if (c.parameters or {}).get("purpose") == "spot_check"]


def _expire_spot_checks(db: Session, session: VerificationSession, m: MonitoringSession) -> dict | None:
    """An issued live check past its deadline counts as failed: a replayed video cannot answer."""
    action = None
    for c in _spot_checks(session):
        if c.status == "issued" and as_utc(c.expires_at) < utcnow():
            c.status = "expired"
            action = _apply_event(db, session, m, "spot_check_failed", at_ms=_elapsed_ms(m), duration_ms=0,
                                  detail=f"No response to live check ({c.challenge_type.replace('_', ' ')})", origin="server")
    return action


def _maybe_issue_spot_check(db: Session, session: VerificationSession) -> dict | None:
    p = DEFAULT_POLICY
    checks = _spot_checks(session)
    if any(c.status == "issued" for c in checks) or len(checks) >= p.spot_check_max:
        return None
    if checks and (utcnow() - as_utc(max(checks, key=lambda c: c.issued_at).issued_at)).total_seconds() < p.spot_check_cooldown_s:
        return None
    # A head movement in a random direction: a recording cannot know which one or when.
    challenge, nonce = generate_challenge(
        db, session, p, category="head", purpose="spot_check",
        rationale="Live check after the camera image looked like a photo or screen",
        ttl_seconds=p.spot_check_ttl_s, timeout_ms=p.spot_check_timeout_ms,
    )
    return serialize_challenge(challenge, nonce)


def record_event(db: Session, session: VerificationSession, ev: ProctorEventIn) -> MonitorStatus:
    m = _require_active(session)
    elapsed_ms = _elapsed_ms(m)
    # An event cannot claim to have happened (or lasted) longer than monitoring has run.
    if ev.at_ms > elapsed_ms + 5000 or ev.duration_ms > elapsed_ms + 5000:
        audit(db, session.id, "proctor_event_rejected", {"type": ev.type, "reason": "timing"}, origin="server")
        db.commit()
        raise HTTPException(422, "Event timing is implausible")

    _expire_spot_checks(db, session, m)
    action = _apply_event(db, session, m, ev.type, at_ms=ev.at_ms, duration_ms=ev.duration_ms, detail=ev.detail, origin="client")
    spot = _maybe_issue_spot_check(db, session) if ev.type == "spoof_suspected" else None
    db.commit()
    return _status(session, m, **action, spot_check=spot)


def submit_spot_check(db: Session, session: VerificationSession, body: EvidenceIn) -> MonitorStatus:
    """Validate a live-check answer server-side — the browser's own pass claim is not trusted."""
    m = _require_active(session)
    c = db.get(Challenge, body.challenge_id)
    if c is None or c.session_id != session.id or (c.parameters or {}).get("purpose") != "spot_check":
        audit(db, session.id, "foreign_challenge", {"challenge_id": body.challenge_id})
        db.commit()
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Live check not found for this session")
    if c.status != "issued":
        audit(db, session.id, "replay_rejected", {"challenge_id": c.id, "status": c.status})
        db.commit()
        raise HTTPException(status.HTTP_409_CONFLICT, "Live check already answered or expired")
    if not verify_secret(body.challenge_nonce, c.nonce_hash):
        audit(db, session.id, "nonce_mismatch", {"challenge_id": c.id})
        db.commit()
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Live check nonce mismatch")

    now = utcnow()
    elapsed = (now - as_utc(c.issued_at) + timedelta(seconds=2)).total_seconds() * 1000
    if as_utc(c.expires_at) < now:
        passed, reason, violation = False, "Answered after the deadline", False
    elif body.duration_ms > elapsed:
        passed, reason, violation = False, "Reported more activity time than had elapsed", True
    else:
        v = validate_evidence(c.challenge_type, c.parameters, body.evidence, body.duration_ms, DEFAULT_POLICY)
        passed, reason, violation = v.passed, v.reason, v.integrity_violation

    db.add(ChallengeResult(
        challenge_id=c.id, passed=passed, client_claimed_pass=body.client_passed, response_duration_ms=body.duration_ms,
        quality_score=body.quality_score, failure_reason=reason, integrity_violation=violation, evidence=body.evidence,
    ))
    c.status = "answered"
    title = c.challenge_type.replace("_", " ")
    kind = "spot_check_passed" if passed else "spot_check_failed"
    action = _apply_event(db, session, m, kind, at_ms=_elapsed_ms(m), duration_ms=body.duration_ms,
                          detail=f"Live check ({title}) {'passed' if passed else 'failed: ' + (reason or 'not completed')}", origin="server")
    db.commit()
    return _status(session, m, **action)


def end(db: Session, session: VerificationSession) -> MonitorStatus:
    m = session.monitoring
    if m is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring not started")
    if m.state == "active":
        _expire_spot_checks(db, session, m)
        # A check still open at the end was never answered.
        for c in _spot_checks(session):
            if c.status == "issued":
                c.status = "expired"
                _apply_event(db, session, m, "spot_check_failed", at_ms=_elapsed_ms(m), duration_ms=0,
                             detail="Monitoring ended before the live check was answered", origin="server")
        m.state = "ended"
        m.ended_at = utcnow()
        session.status = "monitored"
        audit(db, session.id, "monitoring_ended", {"status": m.status, "points": m.points})
        db.commit()
    return _status(session, m)


def _timeline(session: VerificationSession) -> list[dict]:
    """Every accepted monitoring event in order, with the points it added and the running total."""
    events, total = [], 0
    for e in session.audit_events:
        # Client-reported behaviours and server-recorded live-check outcomes.
        if not e.event_type.startswith("proctor_"):
            continue
        kind = e.event_type.removeprefix("proctor_")
        if kind not in EVENT_RULES:
            continue
        points, severity, _ = EVENT_RULES[kind]
        total += points
        meta = e.event_metadata or {}
        events.append({
            "type": kind,
            "at_ms": int(meta.get("at_ms", 0)),
            "duration_ms": int(meta.get("duration_ms", 0)),
            "detail": str(meta.get("detail", "")),
            "points": points,
            "severity": severity,
            "cumulative_points": total,
            "recorded_at": as_utc(e.created_at).isoformat(),
        })
    return events


def _explain(m: MonitoringSession, events: list[dict], duration_s: int) -> str:
    """Deterministic plain-language explanation of the monitoring outcome."""
    mins = f"{duration_s // 60} min {duration_s % 60} s"
    if not events:
        return f"No suspicious behaviour was detected during {mins} of monitoring."
    major = sum(1 for e in events if e["severity"] == "major")
    counts = m.counts or {}
    top = ", ".join(f"{k.replace('_', ' ')} ×{v}" for k, v in sorted(counts.items(), key=lambda kv: -kv[1])[:3])
    head = f"{len(events)} event(s) were recorded during {mins} of monitoring ({major} serious): {top}."
    if m.status == "FLAGGED":
        repeated = [k.replace("_", " ") for k, n in FLAG_ON_REPEAT.items() if counts.get(k, 0) >= n]
        why = (f"repeated serious behaviour ({', '.join(repeated)})" if repeated
               else f"reaching {m.points} of {DEFAULT_POLICY.proctor_flag_points} penalty points")
        return f"{head} The session was flagged for human review after {why}. This is a flag for review, not proof of cheating."
    return f"{head} The total of {m.points} penalty points stayed below the review threshold of {DEFAULT_POLICY.proctor_flag_points}."


def summary(session: VerificationSession) -> dict | None:
    m = session.monitoring
    if m is None:
        return None
    end_t = as_utc(m.ended_at) if m.ended_at else utcnow()
    duration_s = round((end_t - as_utc(m.started_at)).total_seconds())
    events = _timeline(session)
    return {
        "state": m.state,
        "status": m.status,
        "points": m.points,
        "flag_points": DEFAULT_POLICY.proctor_flag_points,
        "counts": m.counts or {},
        "started_at": as_utc(m.started_at).isoformat(),
        "ended_at": as_utc(m.ended_at).isoformat() if m.ended_at else None,
        "flagged_at": as_utc(m.flagged_at).isoformat() if m.flagged_at else None,
        "duration_s": duration_s,
        "events": events,
        "explanation": _explain(m, events, duration_s),
        "rules": {k: {"points": p, "severity": s} for k, (p, s, _) in EVENT_RULES.items()},
    }

from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.agent.tools import audit
from app.database.models import MonitoringSession, VerificationSession
from app.engine.policy_engine import DEFAULT_POLICY
from app.engine.proctor_policy import EVENT_RULES, assess
from app.schemas.monitoring import MonitorStatus, ProctorEventIn
from app.security.nonce import as_utc, utcnow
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


def record_event(db: Session, session: VerificationSession, ev: ProctorEventIn) -> MonitorStatus:
    m = _require_active(session)
    elapsed_ms = (utcnow() - as_utc(m.started_at)).total_seconds() * 1000
    # An event cannot claim to have happened (or lasted) longer than monitoring has run.
    if ev.at_ms > elapsed_ms + 5000 or ev.duration_ms > elapsed_ms + 5000:
        audit(db, session.id, "proctor_event_rejected", {"type": ev.type, "reason": "timing"}, origin="server")
        db.commit()
        raise HTTPException(422, "Event timing is implausible")

    counts = dict(m.counts or {})
    counts[ev.type] = counts.get(ev.type, 0) + 1
    was_flagged = m.status == "FLAGGED"
    a = assess(counts, DEFAULT_POLICY.proctor_flag_points)
    m.counts, m.points, m.status = counts, a.points, a.status
    audit(db, session.id, f"proctor_{ev.type}", {"at_ms": ev.at_ms, "duration_ms": ev.duration_ms, "detail": ev.detail}, origin="client")

    _, severity, message = EVENT_RULES[ev.type]
    action = "warn"
    if a.status == "FLAGGED" and not was_flagged:
        m.flagged_at = utcnow()
        mark_review_pending(session, "Exam monitoring FLAGGED")
        action = "flag"
        message = f"{message} This session has been flagged for review."
        audit(db, session.id, "monitoring_flagged", {"points": a.points})
    db.commit()
    return _status(session, m, action=action, severity=severity, message=message)


def end(db: Session, session: VerificationSession) -> MonitorStatus:
    m = session.monitoring
    if m is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Monitoring not started")
    if m.state == "active":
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
        if e.origin != "client" or not e.event_type.startswith("proctor_"):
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
        repeated = [k.replace("_", " ") for k in ("multiple_faces", "foreign_speech") if counts.get(k, 0) >= 2]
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

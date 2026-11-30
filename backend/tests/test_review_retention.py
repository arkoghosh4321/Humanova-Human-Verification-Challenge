from datetime import timedelta

from sqlalchemy import func, select

from app.config import get_settings
from app.database.connection import SessionLocal
from app.database.models import AuditEvent, Challenge, ChallengeResult, RetentionRun, VerificationResult, VerificationSession
from app.services.retention_service import purge
from tests.test_api_flow import API, answer, new_session
from tests.test_monitoring import age_monitoring, ev, passed_session

KEY = {"X-Reviewer-Key": "test-reviewer-key"}


def escalated_session(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    assert answer(client, sid, h, c, nonce="x" * 43).status_code == 403  # tampering
    assert client.post(f"{API}/sessions/{sid}/complete", headers=h).json()["status"] == "ESCALATE"
    return sid, h


# ── Review workflow ───────────────────────────────────────────
def test_escalate_requires_review_and_report_shows_it(client):
    sid, h = escalated_session(client)
    r = client.get(f"{API}/sessions/{sid}/result", headers=h).json()
    assert r["review"]["status"] == "pending" and "ESCALATE" in r["review"]["reason"]
    assert r["retention"]["held_for_review"] is True and r["retention"]["delete_after"]


def test_pass_needs_no_review(client):
    sid, h = passed_session(client)
    assert client.get(f"{API}/sessions/{sid}/result", headers=h).json()["review"]["status"] == "not_required"


def test_flagged_monitoring_requires_review(client):
    sid, h = passed_session(client)
    client.post(f"{API}/sessions/{sid}/monitor/start", headers=h)
    age_monitoring(sid)
    ev(client, sid, h, "foreign_speech")
    ev(client, sid, h, "foreign_speech")  # second major event → FLAGGED
    review = client.get(f"{API}/sessions/{sid}/result", headers=h).json()["review"]
    assert review["status"] == "pending" and "FLAGGED" in review["reason"]


def test_reviewer_records_decision_without_changing_verdict(client):
    sid, h = escalated_session(client)
    body = {"decision": "cleared", "reviewer": "Prof. Sharma", "note": "Network glitch, not tampering."}
    r = client.post(f"{API}/review/sessions/{sid}", headers=KEY, json=body)
    assert r.status_code == 200 and r.json()["status"] == "cleared" and r.json()["reviewed_by"] == "Prof. Sharma"

    report = client.get(f"{API}/review/sessions/{sid}", headers=KEY).json()
    assert report["decision"]["status"] == "ESCALATE"      # system verdict untouched
    assert report["review"]["status"] == "cleared"
    assert report["event_counts"]["review_recorded"] == 1   # audited
    queue = client.get(f"{API}/review/sessions?status=pending", headers=KEY).json()
    assert sid not in [s["session_id"] for s in queue]


def test_candidate_key_cannot_review(client):
    sid, h = escalated_session(client)
    body = {"decision": "cleared", "reviewer": "me myself", "note": ""}
    assert client.post(f"{API}/review/sessions/{sid}", headers=h, json=body).status_code == 401     # session key ≠ reviewer key
    assert client.post(f"{API}/review/sessions/{sid}", headers={"X-Reviewer-Key": "guess"}, json=body).status_code == 401
    assert client.get(f"{API}/sessions/{sid}/result", headers=h).json()["review"]["status"] == "pending"


def test_reviewer_access_disabled_without_key(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "reviewer_key", "")
    assert client.get(f"{API}/review/sessions", headers=KEY).status_code == 503


def test_undecided_session_cannot_be_reviewed(client):
    sid, h = new_session(client)
    client.post(f"{API}/sessions/{sid}/start", headers=h)
    r = client.post(f"{API}/review/sessions/{sid}", headers=KEY, json={"decision": "cleared", "reviewer": "Prof. X"})
    assert r.status_code == 409


# ── Retention ─────────────────────────────────────────────────
def age_session(sid: str, days: int):
    with SessionLocal() as db:
        s = db.get(VerificationSession, sid)
        s.created_at = s.created_at - timedelta(days=days)
        db.commit()


def counts(sid: str) -> dict:
    with SessionLocal() as db:
        ch = select(Challenge.id).where(Challenge.session_id == sid)
        return {
            "session": db.scalar(select(func.count()).where(VerificationSession.id == sid)),
            "challenges": db.scalar(select(func.count()).select_from(Challenge).where(Challenge.session_id == sid)),
            "results": db.scalar(select(func.count()).select_from(ChallengeResult).where(ChallengeResult.challenge_id.in_(ch))),
            "verdict": db.scalar(select(func.count()).select_from(VerificationResult).where(VerificationResult.session_id == sid)),
            "events": db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.session_id == sid)),
        }


def test_retention_deletes_old_sessions_but_keeps_pending_reviews(client):
    old_pass, _ = passed_session(client)
    old_pending, _ = escalated_session(client)
    recent, _ = passed_session(client)
    assert counts(old_pass)["results"] > 0
    age_session(old_pass, 40)
    age_session(old_pending, 40)

    with SessionLocal() as db:
        run = purge(db, days=30)
    assert run.sessions_deleted >= 1 and run.kept_for_review >= 1

    assert counts(old_pass) == {"session": 0, "challenges": 0, "results": 0, "verdict": 0, "events": 0}  # everything gone
    assert counts(old_pending)["session"] == 1   # held: review still pending
    assert counts(recent)["session"] == 1        # too new to delete


def test_reviewed_session_becomes_deletable(client):
    sid, h = escalated_session(client)
    client.post(f"{API}/review/sessions/{sid}", headers=KEY, json={"decision": "confirmed", "reviewer": "Prof. Rao"})
    age_session(sid, 40)
    with SessionLocal() as db:
        purge(db, days=30)
    assert counts(sid)["session"] == 0


def test_manual_retention_run_is_logged_without_personal_data(client):
    r = client.post(f"{API}/review/retention/run", headers=KEY).json()
    assert r["trigger"] == "manual" and r["retention_days"] == get_settings().retention_days
    status = client.get(f"{API}/review/retention", headers=KEY).json()
    assert status["recent_runs"][0]["trigger"] == "manual"
    with SessionLocal() as db:
        cols = set(RetentionRun.__table__.columns.keys())
    assert cols == {"id", "ran_at", "retention_days", "cutoff", "sessions_deleted", "kept_for_review", "trigger"}


def test_retention_disabled_when_zero(client):
    with SessionLocal() as db:
        assert purge(db, days=0) is None

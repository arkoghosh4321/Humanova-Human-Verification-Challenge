from datetime import timedelta

from app.database.connection import SessionLocal
from app.database.models import MonitoringSession
from app.engine.proctor_policy import assess
from app.engine.policy_engine import DEFAULT_POLICY as P
from tests.test_api_flow import API, new_session, run_to_decision


def passed_session(client):
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    step, _ = run_to_decision(client, sid, h, step)
    assert step["decision"]["status"] == "PASS_CHECKS"
    return sid, h


def age_monitoring(sid: str, seconds: int = 600):
    with SessionLocal() as db:
        m = db.query(MonitoringSession).filter_by(session_id=sid).one()
        m.started_at = m.started_at - timedelta(seconds=seconds)
        db.commit()


def ev(client, sid, h, type_, at_ms=10_000, duration_ms=2000):
    return client.post(f"{API}/sessions/{sid}/monitor/events", headers=h, json={"type": type_, "at_ms": at_ms, "duration_ms": duration_ms})


# ── Pure policy ───────────────────────────────────────────────
def test_assess_levels():
    assert assess({}, 12).status == "CLEAN"
    assert assess({"gaze_away": 2}, 12).status == "WARNED"
    assert assess({"gaze_away": 3, "frequent_head_movement": 3}, 12).status == "FLAGGED"  # 3 + 9 = 12
    assert assess({"foreign_speech": 2}, 12).status == "FLAGGED"  # repeated major flags on its own


# ── API ───────────────────────────────────────────────────────
def test_monitoring_requires_pass(client):
    sid, h = new_session(client)
    client.post(f"{API}/sessions/{sid}/start", headers=h)
    assert client.post(f"{API}/sessions/{sid}/monitor/start", headers=h).status_code == 409


def test_monitoring_warns_then_flags_and_reports(client):
    sid, h = passed_session(client)
    r = client.post(f"{API}/sessions/{sid}/monitor/start", headers=h).json()
    assert r["state"] == "active" and r["status"] == "CLEAN"
    age_monitoring(sid)

    first = ev(client, sid, h, "gaze_away").json()
    assert first["action"] == "warn" and first["status"] == "WARNED" and "eyes" in first["message"]

    ev(client, sid, h, "foreign_speech")
    flagged = ev(client, sid, h, "foreign_speech").json()
    assert flagged["action"] == "flag" and flagged["status"] == "FLAGGED"

    end = client.post(f"{API}/sessions/{sid}/monitor/end", headers=h).json()
    assert end["state"] == "ended"
    assert ev(client, sid, h, "gaze_away").status_code == 409  # no events after the end

    report = client.get(f"{API}/sessions/{sid}/result", headers=h).json()
    mon = report["monitoring"]
    assert mon["status"] == "FLAGGED"
    assert mon["counts"] == {"gaze_away": 1, "foreign_speech": 2}
    assert report["event_counts"]["proctor_foreign_speech"] == 2

    # Monitoring report: ordered timeline with running penalty total, plus a plain-language explanation.
    assert [e["type"] for e in mon["events"]] == ["gaze_away", "foreign_speech", "foreign_speech"]
    assert [e["cumulative_points"] for e in mon["events"]] == [1, 5, 9]
    assert mon["events"][1]["severity"] == "major"
    assert "flagged for human review" in mon["explanation"] and "foreign speech" in mon["explanation"]
    assert mon["rules"]["foreign_speech"] == {"points": 4, "severity": "major"}


def test_clean_monitoring_report(client):
    sid, h = passed_session(client)
    client.post(f"{API}/sessions/{sid}/monitor/start", headers=h)
    client.post(f"{API}/sessions/{sid}/monitor/end", headers=h)
    mon = client.get(f"{API}/sessions/{sid}/result", headers=h).json()["monitoring"]
    assert mon["status"] == "CLEAN" and mon["events"] == []
    assert mon["explanation"].startswith("No suspicious behaviour")


def test_event_from_the_future_is_rejected(client):
    sid, h = passed_session(client)
    client.post(f"{API}/sessions/{sid}/monitor/start", headers=h)
    assert ev(client, sid, h, "look_away", at_ms=3_600_000).status_code == 422


def test_monitoring_extends_session_lifetime(client):
    sid, h = passed_session(client)
    r = client.post(f"{API}/sessions/{sid}/monitor/start", headers=h).json()
    from datetime import datetime, timezone
    remaining = datetime.fromisoformat(r["expires_at"]) - datetime.now(timezone.utc)
    assert remaining > timedelta(minutes=P.monitor_max_minutes - 1)


def test_verification_evidence_closed_during_monitoring(client):
    sid, h = passed_session(client)
    client.post(f"{API}/sessions/{sid}/monitor/start", headers=h)
    nxt = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert nxt["action"] == "decision"  # the agent does not restart verification

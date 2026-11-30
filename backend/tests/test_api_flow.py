from datetime import timedelta

from app.database.connection import SessionLocal
from app.database.models import Challenge

API = "/api/v1"


def good_evidence(c: dict) -> tuple[dict, int]:
    t = c["type"]
    if t == "blink_twice":
        return {"blinks": 2}, 1500
    if t in ("turn_left", "turn_right", "look_up", "look_down"):
        return {"peakDeltaDeg": 30.0, "baselineDeg": 0.0}, 1800
    if t == "smile":
        return {"peakSmile": 0.8, "baselineSmile": 0.1}, 1500
    if t == "follow_dot":
        return {"headCorrelation": 0.9, "gazeCorrelation": 0.2, "yawRangeDeg": 22.0, "gazeRange": 0.1, "samples": 130}, 4300
    raise AssertionError(t)


def backdate(challenge_id: str, seconds: int = 20) -> None:
    """Simulate the time a real user spends performing the challenge."""
    with SessionLocal() as db:
        c = db.get(Challenge, challenge_id)
        c.issued_at = c.issued_at - timedelta(seconds=seconds)
        db.commit()


def new_session(client):
    s = client.post(f"{API}/sessions").json()
    return s["session_id"], {"Authorization": f"Bearer {s['session_token']}"}


def answer(client, sid, h, c, evidence=None, duration=None, nonce=None):
    ev, dur = good_evidence(c)
    backdate(c["id"])
    return client.post(f"{API}/sessions/{sid}/evidence", headers=h, json={
        "challenge_id": c["id"], "challenge_nonce": nonce or c["nonce"], "client_passed": True,
        "duration_ms": duration if duration is not None else dur, "quality_score": 0.9, "evidence": evidence or ev,
    })


def test_health(client):
    assert client.get(f"{API}/health").json() == {"status": "ok"}


def test_requires_credential(client):
    sid, _ = new_session(client)
    assert client.get(f"{API}/sessions/{sid}").status_code == 401
    assert client.get(f"{API}/sessions/{sid}", headers={"Authorization": "Bearer wrong"}).status_code == 404


def test_full_agent_flow_passes(client):
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    seen_categories = set()
    for _ in range(8):
        if step["action"] == "decision":
            break
        c = step["challenge"]
        seen_categories.add(c["category"])
        assert answer(client, sid, h, c).json()["passed"]
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
        assert any(t["node"] == "plan" for t in step["trace"])
    assert step["action"] == "decision"
    assert step["decision"]["status"] == "PASS_CHECKS"
    assert seen_categories == {"head", "eyes", "tracking"}

    report = client.get(f"{API}/sessions/{sid}/result", headers=h).json()
    assert report["decision"]["status"] == "PASS_CHECKS"
    assert len(report["challenges"]) == 3


def test_replay_rejected_and_hold(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    # Asking again while a challenge is open returns the same challenge (hold), without its nonce.
    held = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert held["challenge"]["id"] == c["id"] and held["challenge"]["nonce"] is None
    assert answer(client, sid, h, c).status_code == 200
    assert answer(client, sid, h, c).status_code == 409


def test_failure_triggers_adaptive_retry(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    bad = {"blinks": 0} if c["type"] == "blink_twice" else {"peakDeltaDeg": 2.0, "baselineDeg": 0.0} if c["category"] == "head" else \
        {"headCorrelation": 0.1, "gazeCorrelation": 0.1, "yawRangeDeg": 2.0, "gazeRange": 0.01, "samples": 120}
    ack = answer(client, sid, h, c, evidence=bad).json()
    assert not ack["passed"] and not ack["integrity_violation"]
    # Agent continues collecting missing categories; the failed one is retried later.
    categories = [c["category"]]
    step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    while step["action"] == "challenge":
        categories.append(step["challenge"]["category"])
        answer(client, sid, h, step["challenge"])
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert categories.count(c["category"]) == 2
    assert step["decision"]["status"] == "PASS_CHECKS"


def test_nonce_mismatch_escalates(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    assert answer(client, sid, h, c, nonce="x" * 43).status_code == 403
    decision = client.post(f"{API}/sessions/{sid}/complete", headers=h).json()
    assert decision["status"] == "ESCALATE"


def test_impossible_duration_is_integrity_violation(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    ack = answer(client, sid, h, c, duration=119_000).json()
    assert ack["integrity_violation"]
    step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert step["action"] == "decision" and step["decision"]["status"] == "ESCALATE"


def test_cannot_submit_after_decision(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    client.post(f"{API}/sessions/{sid}/complete", headers=h)
    assert answer(client, sid, h, c).status_code == 409

from datetime import timedelta

from app.database.connection import SessionLocal
from app.database.models import Challenge
from app.engine.policy_engine import DEFAULT_POLICY as P

API = "/api/v1"


def spoof(duration_ms: int, p_real: float = 0.93) -> dict:
    frames = max(1, int(duration_ms / 1000 * 4))
    attack = 1.0 if p_real < 0.5 else 0.0
    return {"model": P.spoof_model_id, "frames": frames, "mean_real": p_real, "min_real": max(0.0, p_real - 0.1),
            "attack_ratio": attack, "median_logit_diff": 2.0 if p_real >= 0.5 else -2.0}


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
    if t == "spoof_scan":
        return {}, 3000
    if t == "speak_digits":
        return {"voicedMs": 1800.0, "avCorrelation": 0.55, "samples": 90}, 4000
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


def answer(client, sid, h, c, evidence=None, duration=None, nonce=None, p_real=0.93, with_spoof=True):
    ev, dur = good_evidence(c)
    dur = duration if duration is not None else dur
    backdate(c["id"])
    body = {
        "challenge_id": c["id"], "challenge_nonce": nonce or c["nonce"], "client_passed": True,
        "duration_ms": dur, "quality_score": 0.9, "evidence": evidence if evidence is not None else ev,
    }
    if with_spoof:
        body["spoof"] = spoof(dur, p_real)
    return client.post(f"{API}/sessions/{sid}/evidence", headers=h, json=body)


def run_to_decision(client, sid, h, step, **answer_kw):
    types = []
    for _ in range(10):
        if step["action"] == "decision":
            return step, types
        types.append(step["challenge"]["type"])
        answer(client, sid, h, step["challenge"], **answer_kw)
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    raise AssertionError("agent did not converge")


def test_health(client):
    assert client.get(f"{API}/health").json() == {"status": "ok"}


def test_requires_credential(client):
    sid, _ = new_session(client)
    assert client.get(f"{API}/sessions/{sid}").status_code == 401
    assert client.get(f"{API}/sessions/{sid}", headers={"Authorization": "Bearer wrong"}).status_code == 404


def test_full_agent_flow_passes(client):
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    step, types = run_to_decision(client, sid, h, step)
    assert step["decision"]["status"] == "PASS_CHECKS"
    assert step["decision"]["spoof"]["frames"] >= P.min_spoof_frames
    assert "spoof_scan" not in types  # enough frames came from the challenges themselves

    report = client.get(f"{API}/sessions/{sid}/result", headers=h).json()
    assert report["decision"]["status"] == "PASS_CHECKS"
    assert len(report["challenges"]) == 4
    voice = next(c for c in report["challenges"] if c["type"] == "speak_digits")
    assert voice["passed"]
    assert all(c["spoof"] for c in report["challenges"])


def test_replay_rejected_and_hold(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    held = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert held["challenge"]["id"] == c["id"] and held["challenge"]["nonce"] is None
    assert answer(client, sid, h, c).status_code == 200
    assert answer(client, sid, h, c).status_code == 409


def test_failure_triggers_adaptive_retry(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    bad = {
        "eyes": {"blinks": 0},
        "head": {"peakDeltaDeg": 2.0, "baselineDeg": 0.0},
        "tracking": {"headCorrelation": 0.1, "gazeCorrelation": 0.1, "yawRangeDeg": 2.0, "gazeRange": 0.01, "samples": 120},
        "voice": {"voicedMs": 100.0, "avCorrelation": 0.05, "samples": 90},
    }[c["category"]]
    ack = answer(client, sid, h, c, evidence=bad).json()
    assert not ack["passed"] and not ack["integrity_violation"]
    step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    step, types = run_to_decision(client, sid, h, step)
    category_of = {"blink_twice": "eyes", "follow_dot": "tracking", "speak_digits": "voice"}
    categories = [c["category"]] + [category_of.get(t, "head") for t in types]
    assert categories.count(c["category"]) == 2  # the failed category was retried once
    assert len(categories) == 5  # four required + one retry
    assert step["decision"]["status"] == "PASS_CHECKS"


def test_presentation_attack_confirmed_then_flagged_for_review(client):
    """Advisory mode: high attack score → texture scan to confirm → INCONCLUSIVE (human review), not ESCALATE."""
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    step, types = run_to_decision(client, sid, h, step, p_real=0.1)
    assert "spoof_scan" in types
    assert step["decision"]["status"] == "INCONCLUSIVE"
    r3 = next(r for r in step["decision"]["rules"] if r["rule"] == "R3")
    assert r3["outcome"] == "fail" and "advisory" in r3["detail"]


def test_missing_spoof_frames_trigger_texture_scan(client):
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    types = []
    while step["action"] == "challenge":
        c = step["challenge"]
        types.append(c["type"])
        answer(client, sid, h, c, with_spoof=(c["type"] == "spoof_scan"))
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert types[-1] == "spoof_scan"
    assert step["decision"]["status"] == "PASS_CHECKS"


def test_fabricated_spoof_rate_is_violation(client):
    sid, h = new_session(client)
    c = client.post(f"{API}/sessions/{sid}/start", headers=h).json()["challenge"]
    ev, dur = good_evidence(c)
    backdate(c["id"])
    body = {"challenge_id": c["id"], "challenge_nonce": c["nonce"], "client_passed": True, "duration_ms": dur,
            "quality_score": 0.9, "evidence": ev, "spoof": {**spoof(dur), "frames": 900}}
    ack = client.post(f"{API}/sessions/{sid}/evidence", headers=h, json=body).json()
    assert ack["integrity_violation"]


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

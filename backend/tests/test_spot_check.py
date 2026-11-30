"""A: a suspected photo/screen during monitoring is scored and can flag the session.
B: it triggers a surprise live check that the server validates; failing or ignoring it flags the session."""

from datetime import timedelta

from app.database.connection import SessionLocal
from app.database.models import Challenge
from app.engine.policy_engine import DEFAULT_POLICY as P
from app.engine.proctor_policy import assess
from tests.test_api_flow import API
from tests.test_monitoring import age_monitoring, ev, passed_session

HEAD = {"turn_left", "turn_right", "look_up", "look_down"}


def monitored(client):
    sid, h = passed_session(client)
    client.post(f"{API}/sessions/{sid}/monitor/start", headers=h)
    age_monitoring(sid)
    return sid, h


def backdate_check(cid: str, seconds: int = 5, expire: bool = False):
    with SessionLocal() as db:
        c = db.get(Challenge, cid)
        c.issued_at -= timedelta(seconds=seconds)
        if expire:
            c.expires_at = c.issued_at  # deadline already passed
        db.commit()


def answer(client, sid, h, check, *, peak=26.0, nonce=None, duration=1800):
    return client.post(f"{API}/sessions/{sid}/monitor/spot-check", headers=h, json={
        "challenge_id": check["id"], "challenge_nonce": nonce or check["nonce"], "client_passed": True,
        "duration_ms": duration, "quality_score": 0.9, "evidence": {"peakDeltaDeg": peak, "baselineDeg": 0.0},
    })


# ── A: scoring ────────────────────────────────────────────────
def test_spoof_rules():
    assert assess({"spoof_suspected": 1}, 12).status == "WARNED"
    assert assess({"spoof_suspected": 2}, 12).status == "FLAGGED"       # repeated → review
    assert assess({"spot_check_failed": 1}, 12).status == "FLAGGED"     # one failed live check → review
    assert assess({"spot_check_passed": 3}, 12).status == "CLEAN"       # passing costs nothing


def test_suspected_spoof_warns_and_issues_live_check(client):
    sid, h = monitored(client)
    r = ev(client, sid, h, "spoof_suspected").json()
    assert r["action"] == "warn" and r["points"] == 4 and r["status"] == "WARNED"
    check = r["spot_check"]
    assert check and check["type"] in HEAD and check["nonce"] and check["params"]["purpose"] == "spot_check"
    assert check["timeout_ms"] == P.spot_check_timeout_ms


# ── B: live check outcomes ───────────────────────────────────
def test_passed_live_check_costs_nothing(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    backdate_check(check["id"])
    r = answer(client, sid, h, check).json()
    assert r["action"] == "ok" and r["points"] == 4 and r["status"] == "WARNED"
    events = client.get(f"{API}/sessions/{sid}/result", headers=h).json()["monitoring"]["events"]
    assert [e["type"] for e in events] == ["spoof_suspected", "spot_check_passed"]


def test_failed_live_check_flags_for_review(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    backdate_check(check["id"])
    r = answer(client, sid, h, check, peak=2.0).json()   # head barely moved — e.g. a video
    assert r["action"] == "flag" and r["status"] == "FLAGGED"
    report = client.get(f"{API}/sessions/{sid}/result", headers=h).json()
    assert report["review"]["status"] == "pending" and "FLAGGED" in report["review"]["reason"]


def test_client_pass_claim_is_not_trusted(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    backdate_check(check["id"])
    r = answer(client, sid, h, check, peak=3.0).json()  # body says client_passed=True
    assert r["status"] == "FLAGGED"


def test_unanswered_live_check_counts_as_failed(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    backdate_check(check["id"], expire=True)
    r = ev(client, sid, h, "gaze_away").json()            # next event notices the expired check
    assert r["status"] == "FLAGGED" and r["counts"]["spot_check_failed"] == 1


def test_check_still_open_at_end_counts_as_failed(client):
    sid, h = monitored(client)
    ev(client, sid, h, "spoof_suspected")
    end = client.post(f"{API}/sessions/{sid}/monitor/end", headers=h).json()
    assert end["status"] == "FLAGGED" and end["counts"]["spot_check_failed"] == 1


def test_wrong_nonce_and_replay_rejected(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    backdate_check(check["id"])
    assert answer(client, sid, h, check, nonce="x" * 43).status_code == 403
    assert answer(client, sid, h, check).status_code == 200
    assert answer(client, sid, h, check).status_code == 409


def test_impossible_duration_fails(client):
    sid, h = monitored(client)
    check = ev(client, sid, h, "spoof_suspected").json()["spot_check"]
    r = answer(client, sid, h, check, duration=60_000).json()  # issued moments ago
    assert r["status"] == "FLAGGED"


def test_cooldown_and_single_open_check(client):
    sid, h = monitored(client)
    first = ev(client, sid, h, "spoof_suspected").json()
    second = ev(client, sid, h, "spoof_suspected").json()
    assert first["spot_check"] and second["spot_check"] is None   # one open at a time / cooldown
    assert second["status"] == "FLAGGED"                           # two suspicions flag on their own


def test_browser_cannot_report_check_outcomes(client):
    sid, h = monitored(client)
    for kind in ("spot_check_passed", "spot_check_failed"):
        assert ev(client, sid, h, kind).status_code == 422

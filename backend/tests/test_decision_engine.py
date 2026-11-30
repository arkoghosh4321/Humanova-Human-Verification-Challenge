from dataclasses import replace

from app.engine.decision_engine import DecisionInput, ResultRecord, decide
from app.engine.policy_engine import DEFAULT_POLICY as P

CLEAN = {"frames": 30, "attack_score": 0.08, "attack_frame_ratio": 0.0}


def r(cat, passed=True, q=0.9, **kw):
    t = {"head": "turn_left", "eyes": "blink_twice", "tracking": "follow_dot", "voice": "speak_digits"}[cat]
    return ResultRecord(challenge_type=t, category=cat, passed=passed, quality=q, **kw)


def all_pass():
    return [r("head"), r("eyes"), r("tracking"), r("voice")]


def rule(d, rid):
    return next(x for x in d.rules if x.rule == rid)


def test_all_required_satisfied_passes():
    d = decide(DecisionInput(P, all_pass(), retries_used=0, spoof_output=CLEAN))
    assert d.status == "PASS_CHECKS"
    assert d.missing == []


def test_missing_with_retries_left_is_retry():
    d = decide(DecisionInput(P, [r("head"), r("eyes"), r("voice")], retries_used=0, spoof_output=CLEAN))
    assert d.status == "RETRY"


def test_failed_mandatory_not_offset_by_other_passes():
    results = [r("head"), r("eyes"), r("voice"), r("head"), r("eyes"), r("tracking", passed=False), r("tracking", passed=False)]
    d = decide(DecisionInput(P, results, retries_used=P.max_retries, spoof_output=CLEAN))
    assert d.status == "ESCALATE"
    assert d.missing == ["tracking"]


def test_failures_under_poor_quality_are_inconclusive():
    results = [r("head"), r("eyes"), r("voice"), r("tracking", passed=False, q=0.2), r("tracking", passed=False, q=0.3)]
    d = decide(DecisionInput(P, results, retries_used=P.max_retries, spoof_output=CLEAN))
    assert d.status == "INCONCLUSIVE"


def test_integrity_violation_escalates_even_with_passes():
    d = decide(DecisionInput(P, all_pass(), retries_used=0, integrity_events=1, spoof_output=CLEAN))
    assert d.status == "ESCALATE"


def test_repeated_multiple_faces_escalates():
    d = decide(DecisionInput(P, all_pass(), retries_used=0, multi_face_events=P.max_multi_face_events, spoof_output=CLEAN))
    assert d.status == "ESCALATE"


# ── Anti-spoofing (R3), enforced mode ──────────────────────────
E = replace(P, spoof_enforcement="enforced")


def test_enforced_attack_score_escalates_despite_perfect_challenges():
    d = decide(DecisionInput(E, all_pass(), retries_used=0, spoof_output={**CLEAN, "attack_score": 0.62}))
    assert d.status == "ESCALATE"
    assert rule(d, "R3").outcome == "fail"


def test_enforced_missing_spoof_evidence_is_inconclusive():
    d = decide(DecisionInput(E, all_pass(), retries_used=0, spoof_output=None))
    assert d.status == "INCONCLUSIVE"


def test_enforced_too_few_spoof_frames_is_inconclusive():
    d = decide(DecisionInput(E, all_pass(), retries_used=0, spoof_output={**CLEAN, "frames": E.min_spoof_frames - 1}))
    assert d.status == "INCONCLUSIVE"


def test_enforced_uncertain_band_is_inconclusive():
    d = decide(DecisionInput(E, all_pass(), retries_used=0, spoof_output={**CLEAN, "attack_score": 0.45}))
    assert d.status == "INCONCLUSIVE"
    assert rule(d, "R3").outcome == "warn"


# ── Anti-spoofing (R3), advisory mode (current default) ────────
def test_default_policy_is_advisory():
    assert P.spoof_enforcement == "advisory"


def test_advisory_attack_score_is_inconclusive_not_escalate():
    d = decide(DecisionInput(P, all_pass(), retries_used=0, spoof_output={**CLEAN, "attack_score": 0.72}))
    assert d.status == "INCONCLUSIVE"
    assert "advisory" in rule(d, "R3").detail


def test_advisory_missing_or_uncertain_evidence_only_warns():
    for spoof in (None, {**CLEAN, "frames": 3}, {**CLEAN, "attack_score": 0.45}):
        d = decide(DecisionInput(P, all_pass(), retries_used=0, spoof_output=spoof))
        assert d.status == "PASS_CHECKS"
        assert rule(d, "R3").outcome == "warn"


def test_advisory_still_enforces_liveness():
    results = [r("head"), r("eyes"), r("voice"), r("tracking", passed=False), r("tracking", passed=False)]
    d = decide(DecisionInput(P, results, retries_used=P.max_retries, spoof_output=CLEAN))
    assert d.status == "ESCALATE"


def test_spoof_rule_states_gap_when_model_absent():
    p = replace(P, spoof_model_available=False, require_spoof_evidence=False)
    d = decide(DecisionInput(p, all_pass(), retries_used=0))
    assert d.status == "PASS_CHECKS"
    assert rule(d, "R3").outcome == "skip"

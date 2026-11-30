from app.engine.decision_engine import DecisionInput, ResultRecord, decide
from app.engine.policy_engine import DEFAULT_POLICY as P


def r(cat, passed=True, q=0.9, **kw):
    t = {"head": "turn_left", "eyes": "blink_twice", "tracking": "follow_dot"}[cat]
    return ResultRecord(challenge_type=t, category=cat, passed=passed, quality=q, **kw)


def test_all_required_satisfied_passes():
    d = decide(DecisionInput(P, [r("head"), r("eyes"), r("tracking")], retries_used=0))
    assert d.status == "PASS_CHECKS"
    assert d.missing == []


def test_missing_with_retries_left_is_retry():
    d = decide(DecisionInput(P, [r("head"), r("eyes")], retries_used=0))
    assert d.status == "RETRY"


def test_failed_mandatory_not_offset_by_other_passes():
    results = [r("head"), r("eyes"), r("head"), r("eyes"), r("tracking", passed=False), r("tracking", passed=False)]
    d = decide(DecisionInput(P, results, retries_used=P.max_retries))
    assert d.status == "ESCALATE"
    assert d.missing == ["tracking"]


def test_failures_under_poor_quality_are_inconclusive():
    results = [r("head"), r("eyes"), r("tracking", passed=False, q=0.2), r("tracking", passed=False, q=0.3)]
    d = decide(DecisionInput(P, results, retries_used=P.max_retries))
    assert d.status == "INCONCLUSIVE"


def test_integrity_violation_escalates_even_with_passes():
    d = decide(DecisionInput(P, [r("head"), r("eyes"), r("tracking")], retries_used=0, integrity_events=1))
    assert d.status == "ESCALATE"


def test_repeated_multiple_faces_escalates():
    d = decide(DecisionInput(P, [r("head"), r("eyes"), r("tracking")], retries_used=0, multi_face_events=P.max_multi_face_events))
    assert d.status == "ESCALATE"


def test_spoof_rule_states_gap_when_model_absent():
    d = decide(DecisionInput(P, [r("head"), r("eyes"), r("tracking")], retries_used=0))
    spoof = next(x for x in d.rules if x.rule == "R3")
    assert spoof.outcome == "skip"

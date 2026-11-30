from app.engine.policy_engine import DEFAULT_POLICY as P
from app.security.validation import validate_evidence

FOLLOW = {"waypoints": [0, 0.8, -0.8, 0.8], "segment_ms": 1300}


def test_blink_pass_and_fail():
    assert validate_evidence("blink_twice", {}, {"blinks": 2}, 1500, P).passed
    v = validate_evidence("blink_twice", {}, {"blinks": 1}, 1500, P)
    assert not v.passed and not v.integrity_violation


def test_impossibly_fast_blinks_are_a_violation():
    v = validate_evidence("blink_twice", {}, {"blinks": 2}, 60, P)
    assert v.integrity_violation


def test_turn_threshold_and_marginal():
    assert not validate_evidence("turn_left", {}, {"peakDeltaDeg": 10}, 2000, P).passed
    v = validate_evidence("turn_left", {}, {"peakDeltaDeg": 19}, 2000, P)
    assert v.passed and v.marginal
    v = validate_evidence("turn_left", {}, {"peakDeltaDeg": 30}, 2000, P)
    assert v.passed and not v.marginal


def test_out_of_range_pose_is_violation():
    assert validate_evidence("look_up", {}, {"peakDeltaDeg": 400}, 2000, P).integrity_violation


def test_follow_dot_requires_full_duration():
    ev = {"headCorrelation": 0.9, "gazeCorrelation": 0.1, "yawRangeDeg": 20, "gazeRange": 0.05, "samples": 100}
    assert validate_evidence("follow_dot", FOLLOW, ev, 4300, P).passed
    assert validate_evidence("follow_dot", FOLLOW, ev, 1000, P).integrity_violation


def test_follow_dot_low_correlation_fails():
    ev = {"headCorrelation": 0.2, "gazeCorrelation": 0.3, "yawRangeDeg": 20, "gazeRange": 0.3, "samples": 100}
    v = validate_evidence("follow_dot", FOLLOW, ev, 4300, P)
    assert not v.passed and not v.integrity_violation


def test_missing_metrics_are_violation():
    assert validate_evidence("smile", {}, {}, 1000, P).integrity_violation

"""Server-side re-validation of client evidence summaries.

The browser computes metrics and claims pass/fail. The server ignores that claim
and decides from the metrics, against its own thresholds. Metrics that are
structurally impossible are flagged as integrity violations — they indicate a
modified client or a bug, never a normal failure.
"""

import math
from dataclasses import dataclass

from app.engine.policy_engine import Policy


@dataclass
class Verdict:
    passed: bool
    reason: str | None = None
    integrity_violation: bool = False
    # How far above threshold the deciding metric was (1.0 = exactly at threshold).
    margin: float | None = None
    marginal: bool = False


def _num(evidence: dict, key: str) -> float | None:
    v = evidence.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        return None
    return float(v)


def _violation(msg: str) -> Verdict:
    return Verdict(passed=False, reason=f"Implausible evidence: {msg}", integrity_violation=True)


def validate_evidence(challenge_type: str, params: dict, evidence: dict, duration_ms: int, policy: Policy) -> Verdict:
    t = policy.thresholds

    if challenge_type == "blink_twice":
        blinks = _num(evidence, "blinks")
        if blinks is None or blinks < 0 or blinks != int(blinks):
            return _violation("blink count missing or not an integer")
        if blinks > 30:
            return _violation("blink count exceeds what is physically possible in the window")
        if blinks >= t.blinks_required and duration_ms < t.blink_min_duration_ms:
            return _violation(f"{int(blinks)} blinks in {duration_ms} ms is faster than a human blink cycle")
        ok = blinks >= t.blinks_required
        return Verdict(ok, None if ok else f"Detected {int(blinks)} of {t.blinks_required} blinks", margin=blinks / t.blinks_required)

    if challenge_type in ("turn_left", "turn_right", "look_up", "look_down"):
        peak = _num(evidence, "peakDeltaDeg")
        if peak is None:
            return _violation("peak pose change missing")
        if abs(peak) > t.max_plausible_pose_deg:
            return _violation(f"pose change of {peak:.0f}° is outside the trackable range")
        need = t.yaw_delta_deg if challenge_type.startswith("turn") else t.pitch_delta_deg
        ok = peak >= need
        margin = peak / need
        return Verdict(
            ok,
            None if ok else f"Peak change {peak:.1f}° below required {need:.0f}°",
            margin=margin,
            marginal=ok and margin < t.marginal_factor,
        )

    if challenge_type == "smile":
        peak, base = _num(evidence, "peakSmile"), _num(evidence, "baselineSmile")
        if peak is None or base is None or not (0 <= peak <= 1 and 0 <= base <= 1):
            return _violation("smile scores missing or outside 0–1")
        ok = peak >= t.smile_peak and peak - base >= t.smile_rise
        return Verdict(ok, None if ok else "Expression change not strong enough", margin=peak / t.smile_peak)

    if challenge_type == "follow_dot":
        head = _num(evidence, "headCorrelation")
        gaze = _num(evidence, "gazeCorrelation")
        yaw_range = _num(evidence, "yawRangeDeg")
        gaze_range = _num(evidence, "gazeRange")
        samples = _num(evidence, "samples")
        if None in (head, gaze, yaw_range, gaze_range, samples):
            return _violation("tracking metrics missing")
        if not (-1 <= head <= 1 and -1 <= gaze <= 1):  # type: ignore[operator]
            return _violation("correlation outside −1…1")
        waypoints = params.get("waypoints", [])
        seg = params.get("segment_ms", policy.follow_dot_segment_ms)
        expected_ms = max(0, len(waypoints) - 1) * seg
        if duration_ms < expected_ms * 0.9:
            return _violation(f"target path takes {expected_ms} ms but response lasted {duration_ms} ms")
        if samples < t.follow_min_samples:  # type: ignore[operator]
            return Verdict(False, f"Only {int(samples)} tracking samples — too few to judge")  # type: ignore[arg-type]
        head_ok = head >= t.follow_min_correlation and yaw_range >= t.follow_min_yaw_range_deg  # type: ignore[operator]
        gaze_ok = gaze >= t.follow_min_correlation and gaze_range >= t.follow_min_gaze_range  # type: ignore[operator]
        best = max(head if head_ok else 0, gaze if gaze_ok else 0)  # type: ignore[type-var]
        ok = head_ok or gaze_ok
        return Verdict(
            ok,
            None if ok else f"Movement did not track the target (head r={head:.2f}, gaze r={gaze:.2f})",
            margin=(best / t.follow_min_correlation) if ok else max(head, gaze) / t.follow_min_correlation,  # type: ignore[type-var,operator]
            marginal=ok and best < t.follow_marginal_correlation,
        )

    if challenge_type == "speak_digits":
        voiced, corr, samples = _num(evidence, "voicedMs"), _num(evidence, "avCorrelation"), _num(evidence, "samples")
        if None in (voiced, corr, samples):
            return _violation("voice metrics missing")
        if voiced < 0 or voiced > duration_ms + 250:  # type: ignore[operator]
            return _violation(f"{voiced:.0f} ms of speech reported in a {duration_ms} ms response")
        if not -1 <= corr <= 1:  # type: ignore[operator]
            return _violation("audio-visual correlation outside −1…1")
        if samples < t.voice_min_samples:  # type: ignore[operator]
            return Verdict(False, f"Only {int(samples)} audio-visual samples — too few to judge")  # type: ignore[arg-type]
        if voiced < t.voice_min_voiced_ms:  # type: ignore[operator]
            return Verdict(False, f"Not enough speech detected ({voiced:.0f} ms, need {t.voice_min_voiced_ms} ms)", margin=voiced / t.voice_min_voiced_ms)  # type: ignore[operator]
        if corr < t.voice_min_av_correlation:  # type: ignore[operator]
            return Verdict(False, f"Speech did not match lip movement (r={corr:.2f}, need {t.voice_min_av_correlation:.2f})", margin=corr / t.voice_min_av_correlation)  # type: ignore[operator]
        margin = corr / t.voice_min_av_correlation  # type: ignore[operator]
        return Verdict(True, margin=margin, marginal=margin < t.marginal_factor)

    if challenge_type == "spoof_scan":
        # Liveness is not tested here; the scan exists to collect anti-spoof frames.
        need_ms = params.get("duration_ms", policy.spoof_scan_ms)
        if duration_ms < need_ms * 0.9:
            return _violation(f"scan lasts {need_ms} ms but response lasted {duration_ms} ms")
        return Verdict(True)

    return _violation(f"unknown challenge type {challenge_type!r}")


@dataclass
class SpoofCheck:
    accepted: bool
    note: str | None = None
    integrity_violation: bool = False


def validate_spoof_summary(summary, duration_ms: int, policy: Policy) -> SpoofCheck:
    """Plausibility of a client anti-spoof summary. Accepted summaries feed decision rule R3."""
    if summary is None:
        return SpoofCheck(False, "No anti-spoof summary attached")
    if summary.model != policy.spoof_model_id:
        return SpoofCheck(False, f"Unrecognised model {summary.model!r} — not counted")
    if summary.frames == 0:
        return SpoofCheck(False, "No frames analysed")
    max_frames = duration_ms / 1000 * policy.max_spoof_fps + 3
    if summary.frames > max_frames:
        return SpoofCheck(False, f"{summary.frames} frames in {duration_ms} ms exceeds the sampling rate", True)
    if summary.min_real > summary.mean_real + 1e-6:
        return SpoofCheck(False, "Minimum frame score exceeds the mean", True)
    if summary.attack_ratio > 0 and summary.min_real >= 0.5:
        return SpoofCheck(False, "Attack frames reported but no frame scored below 0.5", True)
    return SpoofCheck(True)

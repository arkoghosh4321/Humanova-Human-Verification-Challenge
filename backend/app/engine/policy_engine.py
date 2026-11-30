"""Session policy: the single source of truth for requirements, thresholds and budgets.

Every number here is a starting point, not a calibrated value. Thresholds must be
validated against genuine and attack samples before any operational use.
"""

from dataclasses import dataclass, field

CATEGORY_OF: dict[str, str] = {
    "blink_twice": "eyes",
    "turn_left": "head",
    "turn_right": "head",
    "look_up": "head",
    "look_down": "head",
    "smile": "expression",
    "follow_dot": "tracking",
    # Not a liveness challenge: a short still capture that exists to collect
    # anti-spoofing frames when the agent judges that evidence insufficient.
    "spoof_scan": "analysis",
    # Read random server-issued digits aloud; passes on voice activity that is
    # synchronised with lip movement (audio-visual liveness). Content is not transcribed.
    "speak_digits": "voice",
}

TYPES_BY_CATEGORY: dict[str, list[str]] = {}
for _t, _c in CATEGORY_OF.items():
    TYPES_BY_CATEGORY.setdefault(_c, []).append(_t)


@dataclass(frozen=True)
class Thresholds:
    blinks_required: int = 2
    blink_min_duration_ms: int = 250
    yaw_delta_deg: float = 18.0
    pitch_delta_deg: float = 12.0
    max_plausible_pose_deg: float = 90.0
    smile_peak: float = 0.55
    smile_rise: float = 0.25
    follow_min_correlation: float = 0.6
    follow_min_yaw_range_deg: float = 8.0
    follow_min_gaze_range: float = 0.2
    follow_min_samples: int = 30
    # A pass whose metric is below threshold × this factor counts as "marginal".
    marginal_factor: float = 1.15
    follow_marginal_correlation: float = 0.7
    # Voice challenge (uncalibrated starting points)
    voice_min_voiced_ms: int = 800
    voice_min_av_correlation: float = 0.25
    voice_min_samples: int = 20


@dataclass(frozen=True)
class Policy:
    version: str = "2026.11-mvp"
    required_categories: tuple[str, ...] = ("head", "eyes", "tracking", "voice")
    max_challenges: int = 8
    speak_digits_count: int = 4
    speak_digits_timeout_ms: int = 10000

    # ── Continuous monitoring (after PASS_CHECKS) ─────────────────
    monitor_max_minutes: int = 120
    # Penalty points at which a monitored session is FLAGGED for human review.
    proctor_flag_points: int = 12
    # Surprise live check issued when the anti-spoof score drops during monitoring.
    spot_check_max: int = 3
    spot_check_cooldown_s: int = 60
    spot_check_timeout_ms: int = 8000
    # Time to finish the check, including network delay; unanswered after this counts as failed.
    spot_check_ttl_s: int = 30
    max_retries: int = 2
    max_confirmations: int = 1
    low_quality: float = 0.5
    # Client-reported multiple-face events tolerated before escalation.
    max_multi_face_events: int = 3
    follow_dot_segment_ms: int = 1300

    # ── Anti-spoofing (Milestone 4) ───────────────────────────────
    # Model runs in the browser. Evidence is only counted if it names this model.
    spoof_model_available: bool = True
    # MiniFASNet V2 + V1SE ensemble (Minivision, Apache-2.0). Replaced the facenox
    # INT8 model on 2026-12-01: on our webcam that model scored genuine faces
    # 0.09–0.75; this ensemble scored the same clips 0.94–1.00.
    spoof_model_id: str = "minifasnet-v2-v1se-ensemble"
    require_spoof_evidence: bool = True
    # "advisory": the model cannot ESCALATE on its own — a high attack score yields
    # INCONCLUSIVE (human review) and missing frames only warn. Chosen after the
    # 2026-11-30 pilot: on our webcam 4 of 5 genuine clips scored P(real) < 0.5
    # (domain shift), while liveness challenges caught 2 of 2 phone attacks.
    # Switch to "enforced" once the threshold is calibrated on recorded attacks.
    spoof_enforcement: str = "advisory"
    # attack_score = 1 − frame-weighted mean P(real). UNCALIBRATED: the model's
    # published metrics are on CelebA-Spoof, not on webcams with MediaPipe crops.
    spoof_attack_threshold: float = 0.5
    # Scores in [uncertain_low, threshold) are treated as unresolved.
    spoof_uncertain_low: float = 0.4
    # At or above this the agent stops collecting evidence early.
    spoof_strong_attack: float = 0.7
    min_spoof_frames: int = 12
    max_spoof_scans: int = 1
    spoof_scan_ms: int = 3000
    # Plausibility: the client samples ~4 Hz; anything above this rate is fabricated.
    max_spoof_fps: float = 10.0
    thresholds: Thresholds = field(default_factory=Thresholds)

    def summary(self) -> dict:
        return {
            "version": self.version,
            "required_categories": list(self.required_categories),
            "max_challenges": self.max_challenges,
            "max_retries": self.max_retries,
            "spoof_model_available": self.spoof_model_available,
            "spoof_model_id": self.spoof_model_id,
            "require_spoof_evidence": self.require_spoof_evidence,
            "spoof_enforcement": self.spoof_enforcement,
        }


DEFAULT_POLICY = Policy()

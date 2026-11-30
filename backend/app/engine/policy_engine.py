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


@dataclass(frozen=True)
class Policy:
    version: str = "2026.11-mvp"
    required_categories: tuple[str, ...] = ("head", "eyes", "tracking")
    max_challenges: int = 6
    max_retries: int = 2
    max_confirmations: int = 1
    low_quality: float = 0.5
    # Client-reported multiple-face events tolerated before escalation.
    max_multi_face_events: int = 3
    # Anti-spoofing (Milestone 4). While no model is deployed, the agent cannot
    # request analysis and the decision explicitly states the gap.
    spoof_model_available: bool = False
    require_spoof_evidence: bool = False
    spoof_attack_threshold: float = 0.5
    follow_dot_segment_ms: int = 1300
    thresholds: Thresholds = field(default_factory=Thresholds)

    def summary(self) -> dict:
        return {
            "version": self.version,
            "required_categories": list(self.required_categories),
            "max_challenges": self.max_challenges,
            "max_retries": self.max_retries,
            "spoof_model_available": self.spoof_model_available,
        }


DEFAULT_POLICY = Policy()

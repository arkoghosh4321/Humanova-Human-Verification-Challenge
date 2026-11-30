"""Deterministic scoring for continuous monitoring after verification.

The browser detects behaviours (eyes away, head turned, other voice…) and reports
them as events. This module — not the browser — decides how serious they are,
what the candidate is told, and when the session is flagged for human review.
"""

from dataclasses import dataclass

# points, severity, message shown to the candidate
EVENT_RULES: dict[str, tuple[int, str, str]] = {
    "gaze_away": (1, "minor", "Please keep your eyes on the screen."),
    "look_away": (1, "minor", "Please face the screen."),
    "background_noise": (1, "minor", "Background noise detected — please move to a quiet place."),
    "no_face": (2, "minor", "Your face is not visible — please return to the camera."),
    "frequent_head_movement": (3, "major", "Frequent head movement detected. This is being recorded."),
    "frequent_eye_movement": (3, "major", "Repeated eye movement away from the screen detected. This is being recorded."),
    "multiple_faces": (4, "major", "Another person is visible. Only the candidate may be present."),
    "foreign_speech": (4, "major", "Another voice was detected. Only the candidate may speak."),
}

EVENT_TYPES = tuple(EVENT_RULES)


@dataclass
class ProctorAssessment:
    points: int
    status: str  # CLEAN | WARNED | FLAGGED
    counts: dict[str, int]
    major_events: int


def assess(counts: dict[str, int], flag_points: int) -> ProctorAssessment:
    points = sum(EVENT_RULES[t][0] * n for t, n in counts.items() if t in EVENT_RULES)
    major = sum(n for t, n in counts.items() if t in EVENT_RULES and EVENT_RULES[t][1] == "major")
    # Repeated major behaviours flag on their own, regardless of total points.
    repeated_major = counts.get("multiple_faces", 0) >= 2 or counts.get("foreign_speech", 0) >= 2
    if points >= flag_points or repeated_major:
        status = "FLAGGED"
    elif points > 0:
        status = "WARNED"
    else:
        status = "CLEAN"
    return ProctorAssessment(points=points, status=status, counts=dict(counts), major_events=major)

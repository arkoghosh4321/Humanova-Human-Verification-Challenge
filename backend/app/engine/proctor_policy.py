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
    # Anti-spoof score stayed low for several seconds — possible photo or replayed video.
    "spoof_suspected": (4, "major", "Your camera image looks like a photo or a screen. Please make sure you are live in front of the camera."),
    # Server-recorded outcomes of the surprise live check issued after spoof_suspected.
    "spot_check_failed": (6, "major", "The live check was not completed correctly."),
    "spot_check_passed": (0, "minor", "Live check passed — thank you."),
}

EVENT_TYPES = tuple(EVENT_RULES)
# Events only the server may record (never accepted from the browser).
SERVER_ONLY_EVENTS = ("spot_check_failed", "spot_check_passed")
# Any of these, at the given count, flags the session on its own regardless of points.
FLAG_ON_REPEAT = {"multiple_faces": 2, "foreign_speech": 2, "spoof_suspected": 2, "spot_check_failed": 1}


@dataclass
class ProctorAssessment:
    points: int
    status: str  # CLEAN | WARNED | FLAGGED
    counts: dict[str, int]
    major_events: int


def assess(counts: dict[str, int], flag_points: int) -> ProctorAssessment:
    points = sum(EVENT_RULES[t][0] * n for t, n in counts.items() if t in EVENT_RULES)
    major = sum(n for t, n in counts.items() if t in EVENT_RULES and EVENT_RULES[t][1] == "major" and EVENT_RULES[t][0] > 0)
    # Repeated serious behaviours (or one failed live check) flag on their own, regardless of total points.
    repeated_major = any(counts.get(t, 0) >= n for t, n in FLAG_ON_REPEAT.items())
    if points >= flag_points or repeated_major:
        status = "FLAGGED"
    elif points > 0:
        status = "WARNED"
    else:
        status = "CLEAN"
    return ProctorAssessment(points=points, status=status, counts=dict(counts), major_events=major)

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.challenge import ChallengeOut

ProctorEventType = Literal[
    "gaze_away",
    "look_away",
    "background_noise",
    "no_face",
    "frequent_head_movement",
    "frequent_eye_movement",
    "multiple_faces",
    "foreign_speech",
    "spoof_suspected",
]  # spot_check_passed / spot_check_failed are server-recorded only


class ProctorEventIn(BaseModel):
    type: ProctorEventType
    # Milliseconds since monitoring started, per the client clock.
    at_ms: int = Field(ge=0, le=24 * 3600 * 1000)
    duration_ms: int = Field(ge=0, le=3600 * 1000)
    detail: str = Field(default="", max_length=200)


class MonitorStatus(BaseModel):
    state: Literal["active", "ended"]
    status: Literal["CLEAN", "WARNED", "FLAGGED"]
    points: int
    flag_points: int
    counts: dict[str, int]
    # What the client should do about the event just reported.
    action: Literal["none", "warn", "flag", "ok"] = "none"
    severity: Literal["minor", "major"] | None = None
    message: str | None = None
    # A surprise live check the candidate must complete now (issued after a suspected photo/screen).
    spot_check: ChallengeOut | None = None
    started_at: datetime
    ended_at: datetime | None = None
    expires_at: datetime

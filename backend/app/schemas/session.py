from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

ClientEventType = Literal[
    "face_lost",
    "face_reacquired",
    "multiple_faces",
    "challenge_paused",
    "challenge_resumed",
    "quality_warning",
]


class SessionCreated(BaseModel):
    session_id: str
    # Short-lived bearer credential scoped to this session. Shown once; only its hash is stored.
    session_token: str
    expires_at: datetime
    policy: dict


class SessionState(BaseModel):
    session_id: str
    status: str
    created_at: datetime
    expires_at: datetime
    challenges_issued: int
    retries_used: int


class ClientEventIn(BaseModel):
    event_type: ClientEventType
    metadata: dict[str, str | int | float | bool] = Field(default_factory=dict, max_length=8)

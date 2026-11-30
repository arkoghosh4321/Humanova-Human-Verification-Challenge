import math
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

ChallengeType = Literal["blink_twice", "turn_left", "turn_right", "look_up", "look_down", "smile", "follow_dot"]


class ChallengeOut(BaseModel):
    id: str
    type: ChallengeType
    category: str
    sequence_number: int
    timeout_ms: int
    params: dict
    # One-time value; must be echoed back with the evidence for this challenge.
    nonce: str | None = None
    rationale: str
    expires_at: datetime


class EvidenceIn(BaseModel):
    challenge_id: str = Field(min_length=36, max_length=36)
    challenge_nonce: str = Field(min_length=20, max_length=128)
    client_passed: bool
    duration_ms: int = Field(ge=0, le=120_000)
    quality_score: float = Field(ge=0, le=1)
    evidence: dict[str, float] = Field(max_length=16)

    @field_validator("evidence")
    @classmethod
    def finite(cls, v: dict[str, float]) -> dict[str, float]:
        for k, x in v.items():
            if len(k) > 40 or not math.isfinite(x):
                raise ValueError(f"invalid evidence entry {k!r}")
        return v


class EvidenceAck(BaseModel):
    challenge_id: str
    challenge_type: str
    accepted: bool
    passed: bool
    reason: str | None
    integrity_violation: bool
    marginal: bool

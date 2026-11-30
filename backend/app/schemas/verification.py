from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.challenge import ChallengeOut, EvidenceAck


class TraceStep(BaseModel):
    node: str
    message: str


class RuleOut(BaseModel):
    rule: str
    title: str
    outcome: Literal["pass", "warn", "fail", "skip"]
    detail: str


class DecisionOut(BaseModel):
    status: Literal["PASS_CHECKS", "RETRY", "INCONCLUSIVE", "ESCALATE"]
    risk_score: float
    risk_note: str = "Display only — uncalibrated, not used for the decision"
    challenge_score: float
    face_quality_score: float
    satisfied: list[str]
    missing: list[str]
    spoof: dict | None = None
    rules: list[RuleOut]
    explanation: str
    explanation_source: Literal["llm", "template"] = "template"
    explanation_template: str | None = None
    explanation_model: str | None = None
    policy_version: str
    decided_at: datetime


class AgentStepOut(BaseModel):
    action: Literal["challenge", "decision"]
    challenge: ChallengeOut | None = None
    decision: DecisionOut | None = None
    trace: list[TraceStep]


class ChallengeReport(BaseModel):
    sequence_number: int
    type: str
    category: str
    purpose: str
    rationale: str
    status: str
    passed: bool | None
    duration_ms: int | None
    quality_score: float | None
    failure_reason: str | None
    evidence: dict | None
    spoof: dict | None = None


class VerificationReport(BaseModel):
    session_id: str
    session_status: str
    created_at: datetime
    completed_at: datetime | None
    decision: DecisionOut | None
    challenges: list[ChallengeReport]
    event_counts: dict[str, int]
    monitoring: dict | None = None
    review: dict | None = None
    retention: dict | None = None


__all__ = ["AgentStepOut", "ChallengeOut", "DecisionOut", "EvidenceAck", "RuleOut", "TraceStep", "VerificationReport"]

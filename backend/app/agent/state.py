import operator
from typing import Annotated, Any, Literal, TypedDict

Action = Literal["issue_challenge", "request_spoof_analysis", "decide", "hold"]

# The complete, closed set of things the agent may do. A future LLM planner
# selects from this list only; anything else is rejected by the plan node.
PERMITTED_ACTIONS: tuple[Action, ...] = ("issue_challenge", "request_spoof_analysis", "decide", "hold")


class ResultView(TypedDict):
    sequence_number: int
    type: str
    category: str
    purpose: str
    passed: bool
    quality: float
    margin: float | None
    marginal: bool
    integrity_violation: bool
    failure_reason: str | None


class Assessment(TypedDict):
    satisfied: list[str]
    missing: list[str]
    attempted: list[str]
    marginal: list[str]
    issued: int
    retries_used: int
    confirmations_used: int
    integrity_violations: int
    multi_face_events: int


class Plan(TypedDict, total=False):
    action: Action
    category: str
    purpose: Literal["required", "retry", "confirmation", "analysis"]
    exclude_types: list[str]
    guidance: str
    rationale: str
    # Specific challenge type chosen by the planner (validated); absent = random within category.
    challenge_type: str


class TraceStep(TypedDict):
    node: str
    message: str


class AgentState(TypedDict, total=False):
    session_id: str
    force_decision: bool
    # observe
    session_status: str
    session_expired: bool
    results: list[ResultView]
    outstanding: dict | None
    event_counts: dict[str, int]
    # analyze
    assessment: Assessment
    spoof: dict
    # plan / execute / decide
    plan: Plan
    challenge: dict | None
    decision: dict | None
    # (DecisionInput, Decision) handed from decide → explain; never returned to clients.
    pending_decision: Any
    # Append-only reasoning trace — every node adds to it.
    trace: Annotated[list[TraceStep], operator.add]

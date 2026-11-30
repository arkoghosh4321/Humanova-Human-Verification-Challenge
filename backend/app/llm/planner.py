"""LLM selection among rule-permitted options.

The LLM receives structured evidence (no images, audio, IDs or personal data)
and the list of permitted options. It returns an option id, an optional challenge
type and a short rationale. Anything outside the list is rejected.
"""

import json

from pydantic import BaseModel, Field, ValidationError

from app.agent.options import Option
from app.agent.state import AgentState, Plan
from app.engine.policy_engine import Policy
from app.llm.client import LLMClient, LLMError

SYSTEM = """You are the planning component of HumanGuard, a privacy-first liveness verification system.
Your job: choose the single best NEXT step from a list of permitted options.

Hard rules:
- You MUST choose exactly one option_id from the list. Never invent an option.
- If the option allows several challenge types, you may choose one in challenge_type, or null to let the system pick randomly.
- You never decide whether the person passes. A deterministic policy engine does that. Choosing "decide" only submits the evidence.
- Do not speculate about identity, intent, ethnicity, age or appearance.

Guidance:
- Prefer collecting missing evidence; after a failure with good quality, prefer a different challenge type than the one that failed.
- Prefer variety and unpredictability in challenge types.
- Keep the session short for genuine users; avoid optional checks when evidence is already strong.
- Rationale: one sentence, max 200 characters, factual, referring to the evidence given.

Respond with JSON only: {"option_id": "<id>", "challenge_type": "<type or null>", "rationale": "<one sentence>"}"""


class LLMChoice(BaseModel):
    option_id: str = Field(max_length=8)
    challenge_type: str | None = Field(default=None, max_length=32)
    rationale: str = Field(min_length=1, max_length=400)


def _evidence(state: AgentState, policy: Policy) -> dict:
    a = state["assessment"]
    spoof = state.get("spoof", {})
    return {
        "required_categories": list(policy.required_categories),
        "satisfied": [c for c in a["satisfied"] if c in policy.required_categories],
        "missing": a["missing"],
        "results_so_far": [
            {k: r[k] for k in ("sequence_number", "type", "category", "purpose", "passed", "quality", "margin", "marginal", "failure_reason")}
            for r in state.get("results", [])
        ],
        "budget": {"challenges_issued": a["issued"], "max_challenges": policy.max_challenges,
                   "retries_used": a["retries_used"], "max_retries": policy.max_retries},
        "anti_spoof": {"state": spoof.get("state"), "summary": spoof.get("summary"), "mode": policy.spoof_enforcement},
        "multiple_face_reports": a["multi_face_events"],
    }


def llm_choose(llm: LLMClient, state: AgentState, policy: Policy, options: list[Option], recommended: Option | None) -> tuple[Plan, str]:
    """Returns (plan, rationale). Raises LLMError on any invalid or failed response."""
    prompt = json.dumps({
        "evidence": _evidence(state, policy),
        "options": [{"option_id": o["id"], "description": o["summary"], "allowed_challenge_types": o["types"]} for o in options],
        "rule_based_recommendation": recommended["id"] if recommended else None,
    }, default=str)
    raw = llm.generate_json(SYSTEM, prompt)
    try:
        choice = LLMChoice.model_validate(raw)
    except ValidationError as e:
        raise LLMError(f"malformed choice: {e.errors()[0]['msg']}") from e

    option = next((o for o in options if o["id"] == choice.option_id), None)
    if option is None:
        raise LLMError(f"chose {choice.option_id!r}, which is not a permitted option")
    plan: Plan = dict(option["plan"])  # type: ignore[assignment]
    ctype = choice.challenge_type if choice.challenge_type not in (None, "", "null") else None
    if ctype is not None:
        if ctype not in option["types"]:
            raise LLMError(f"chose challenge type {ctype!r}, not allowed for {option['id']}")
        plan["challenge_type"] = ctype
    rationale = " ".join(choice.rationale.split())[:200]
    plan["rationale"] = rationale
    return plan, rationale

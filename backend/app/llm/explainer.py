"""LLM-written explanation of a policy decision.

The status is fixed by the deterministic policy engine before this runs. The
LLM only rewords the facts; output that names a different status, or is
malformed, is discarded in favour of the deterministic template.
"""

import json
import re

from pydantic import BaseModel, Field, ValidationError

from app.engine.decision_engine import Decision, DecisionInput
from app.llm.client import LLMClient, LLMError

STATUSES = ("PASS_CHECKS", "RETRY", "INCONCLUSIVE", "ESCALATE")

SYSTEM = """You write the explanation shown on HumanGuard verification reports, read by exam/interview reviewers.
The final status has ALREADY been decided by a deterministic policy engine. You only explain it.

Rules:
- Write 2–4 plain-English sentences, max 600 characters.
- Include the exact status token given (e.g. PASS_CHECKS) once, and never mention any other status token.
- Use only the facts provided. Do not invent numbers, events or causes.
- Never say or imply the person cheated, lied or is a fraud; describe evidence, not character.
- Mention any anti-spoofing caveat (e.g. advisory mode or missing frames) if present in the rules.
- No markdown, no lists.

Respond with JSON only: {"explanation": "<text>"}"""


class LLMExplanation(BaseModel):
    explanation: str = Field(min_length=20, max_length=900)


def llm_explain(llm: LLMClient, d: Decision, inp: DecisionInput) -> str:
    facts = {
        "status": d.status,
        "rules": [{"rule": r.rule, "title": r.title, "outcome": r.outcome, "detail": r.detail} for r in d.rules],
        "challenges": [{"type": r.challenge_type, "category": r.category, "passed": r.passed,
                        "quality": round(r.quality, 2), "failure_reason": r.failure_reason} for r in inp.results],
        "satisfied_categories": d.satisfied,
        "missing_categories": d.missing,
    }
    raw = llm.generate_json(SYSTEM, json.dumps(facts, default=str))
    try:
        text = " ".join(LLMExplanation.model_validate(raw).explanation.split())
    except ValidationError as e:
        raise LLMError(f"malformed explanation: {e.errors()[0]['msg']}") from e

    mentioned = set(re.findall(r"\b(PASS_CHECKS|RETRY|INCONCLUSIVE|ESCALATE)\b", text))
    if d.status not in mentioned:
        raise LLMError("explanation does not state the decided status")
    if mentioned - {d.status}:
        raise LLMError(f"explanation mentions a different status ({', '.join(sorted(mentioned - {d.status}))})")
    return text

"""What the agent is allowed to do next.

`hard_constraint` covers situations with exactly one safe action (wait for an
open challenge, stop on tampering, stop when the budget or session runs out).
Those are decided by rules alone and never offered to an LLM.

`candidate_options` enumerates every *permitted* next action otherwise. The
rule-based planner picks one of these; an LLM planner may pick a different one,
but can never act outside this list.
"""

from typing import TypedDict

from app.agent.state import AgentState, Plan
from app.engine.policy_engine import TYPES_BY_CATEGORY, Policy


class Option(TypedDict):
    id: str
    plan: Plan
    # challenge types the planner may pick for this option (empty for decide)
    types: list[str]
    summary: str


def hard_constraint(state: AgentState, policy: Policy) -> Plan | None:
    a = state["assessment"]
    if state.get("outstanding") and not state.get("force_decision"):
        return {"action": "hold", "rationale": "A challenge is still open — waiting for its evidence"}
    if state.get("force_decision"):
        return {"action": "decide", "rationale": "Completion requested — submitting current evidence"}
    if a["integrity_violations"]:
        return {"action": "decide", "rationale": "Integrity violation recorded — no further evidence can be trusted"}
    spoof = state.get("spoof", {})
    if spoof.get("state") == "strong_attack" and policy.spoof_enforcement != "advisory":
        return {"action": "decide", "rationale": f"Strong presentation-attack evidence (score {spoof['summary']['attack_score']:.2f}) — stopping early"}
    if state.get("session_expired"):
        return {"action": "decide", "rationale": "Session expired"}
    if a["issued"] >= policy.max_challenges:
        return {"action": "decide", "rationale": f"Challenge budget of {policy.max_challenges} exhausted"}
    return None


def _types(category: str, exclude: list[str] | None = None) -> list[str]:
    pool = TYPES_BY_CATEGORY[category]
    allowed = [t for t in pool if t not in (exclude or [])]
    return allowed or list(pool)


def candidate_options(state: AgentState, policy: Policy) -> list[Option]:
    a = state["assessment"]
    results = state.get("results", [])
    spoof = state.get("spoof", {})
    advisory = policy.spoof_enforcement == "advisory"
    opts: list[Option] = []

    def add(plan: Plan, types: list[str], summary: str) -> None:
        opts.append({"id": f"o{len(opts) + 1}", "plan": plan, "types": types, "summary": summary})

    unattempted = [c for c in a["missing"] if c not in a["attempted"]]
    failed_missing = [c for c in a["missing"] if c in a["attempted"]]

    # 1. Required evidence never attempted: the only permitted moves are to collect it (any order).
    if unattempted:
        for cat in unattempted:
            add({"action": "issue_challenge", "category": cat, "purpose": "required",
                 "rationale": f"No {cat} evidence yet — issuing a challenge for it"},
                _types(cat), f"Issue a first {cat} challenge")
        return opts

    # 2. Required evidence attempted but failed: retry while the budget allows, otherwise decide.
    if failed_missing:
        if a["retries_used"] >= policy.max_retries:
            add({"action": "decide", "rationale": f"Retry budget exhausted with {', '.join(failed_missing)} still unsatisfied"},
                [], "Submit to the policy engine (retry budget exhausted)")
            return opts
        for cat in failed_missing:
            last = [r for r in results if r["category"] == cat][-1]
            low_q = last["quality"] < policy.low_quality
            exclude = [] if (cat == "voice" or low_q) else [last["type"]]
            plan: Plan = {"action": "issue_challenge", "category": cat, "purpose": "retry", "exclude_types": exclude,
                          "rationale": f"{last['type']} failed ({last['failure_reason']}) — retrying {cat}"}
            if cat == "voice":
                plan["guidance"] = "Allow microphone access, face the camera and read the numbers clearly"
            elif low_q:
                plan["guidance"] = "Face a light source and keep your whole face centred in the frame"
            add(plan, _types(cat, exclude), f"Retry {cat} (last attempt: {last['type']} failed, quality {last['quality']:.2f})")
        return opts

    # 3. All required liveness evidence collected: optional extra checks, or decide.
    needs_scan = ("insufficient", "uncertain") + (("attack", "strong_attack") if advisory else ())
    if spoof.get("available") and spoof.get("state") in needs_scan and spoof["scans_used"] < policy.max_spoof_scans:
        add({"action": "request_spoof_analysis", "category": "analysis", "purpose": "analysis",
             "rationale": f"Anti-spoof evidence is {spoof['state']} — requesting a still texture scan"},
            ["spoof_scan"], f"Request a texture scan (anti-spoof state: {spoof['state']})")
    if a["confirmations_used"] < policy.max_confirmations:
        for cat in a["marginal"]:
            done = [r["type"] for r in results if r["category"] == cat]
            add({"action": "issue_challenge", "category": cat, "purpose": "confirmation", "exclude_types": done,
                 "rationale": f"{cat} evidence passed only marginally — requesting one confirmation"},
                _types(cat, done), f"Confirm marginal {cat} evidence with a different challenge")
        if a["multi_face_events"] and "head" not in a["marginal"]:
            done = [r["type"] for r in results if r["category"] == "head"]
            add({"action": "issue_challenge", "category": "head", "purpose": "confirmation", "exclude_types": done,
                 "rationale": "A second face appeared during the session — requesting a confirmation challenge"},
                _types("head", done), "Confirm presence with a head challenge (a second face was reported)")
    add({"action": "decide", "rationale": "All required evidence collected"}, [], "Submit all evidence to the policy engine")
    return opts


def match_option(options: list[Option], plan: Plan) -> Option | None:
    """Find the option the rule-based planner's plan corresponds to."""
    for o in options:
        p = o["plan"]
        if p["action"] == plan["action"] and p.get("category") == plan.get("category") and p.get("purpose") == plan.get("purpose"):
            return o
    return None

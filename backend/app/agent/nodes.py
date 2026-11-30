"""LangGraph nodes: observe → evaluate → analyze → plan → (execute | decide → explain | hold).

Planning is layered: hard constraints (options.hard_constraint) are always
rule-decided; otherwise an optional LLM (Gemini) may choose among the
rule-permitted options, validated by a guard, with `rule_based_plan` as the
fallback. The decision itself always comes from the deterministic policy engine.
"""

import re
import secrets

from langchain_core.runnables import RunnableConfig
from sqlalchemy.orm import Session

from app.agent import tools
from app.agent.options import candidate_options, hard_constraint, match_option
from app.agent.state import PERMITTED_ACTIONS, AgentState, Assessment, Plan, ResultView
from app.config import get_settings
from app.database.models import VerificationSession
from app.engine.policy_engine import Policy
from app.llm.client import LLMError
from app.llm.explainer import llm_explain
from app.llm.planner import llm_choose

TITLES = {
    "blink_twice": "Blink twice", "turn_left": "Turn left", "turn_right": "Turn right",
    "look_up": "Look up", "look_down": "Look down", "smile": "Smile", "follow_dot": "Follow target",
    "spoof_scan": "Texture scan",
    "speak_digits": "Speak digits",
}


def _ctx(config: RunnableConfig) -> tuple[Session, VerificationSession, Policy]:
    c = config["configurable"]
    return c["db"], c["session"], c["policy"]


def _step(node: str, message: str) -> dict:
    return {"trace": [{"node": node, "message": message}]}


def _public(err: Exception) -> str:
    """Error text for the user-visible trace: no vendor/model names, and nothing that could be a credential."""
    text = re.sub(r"\bgemini-[\w.\-]+", "AI model", str(err), flags=re.IGNORECASE)
    # Defence in depth: redact any long token-like string (API keys, bearer tokens) that slipped through.
    return re.sub(r"[A-Za-z0-9_\-.]{24,}", "[redacted]", text)


# ── observe ───────────────────────────────────────────────────
def observe(state: AgentState, config: RunnableConfig) -> dict:
    db, session, _ = _ctx(config)
    history = tools.get_session_history(db, session)
    out = history["outstanding"]
    counts = history["event_counts"]
    client_events = counts.get("face_lost", 0) + counts.get("multiple_faces", 0)
    return {
        "session_status": session.status,
        "session_expired": session.status == "expired",
        "results": history["results"],
        "outstanding": tools.serialize_challenge(out, None) if out else None,
        "event_counts": counts,
        **_step("observe", f"{len(history['results'])} result(s) on record, {client_events} presence event(s)"
                + (f", challenge #{out.sequence_number} still open" if out else "")),
    }


# ── evaluate ──────────────────────────────────────────────────
def evaluate(state: AgentState, config: RunnableConfig) -> dict:
    results = state.get("results", [])
    if not results:
        return _step("evaluate", "No evidence yet — starting fresh")
    r = results[-1]
    name = TITLES.get(r["type"], r["type"])
    if r["integrity_violation"]:
        return _step("evaluate", f"{name}: evidence rejected as implausible — {r['failure_reason']}")
    if r["passed"]:
        extra = f", margin ×{r['margin']:.2f}" if r["margin"] else ""
        return _step("evaluate", f"{name}: satisfied (quality {r['quality']:.2f}{extra}{', marginal' if r['marginal'] else ''})")
    return _step("evaluate", f"{name}: not satisfied — {r['failure_reason']} (quality {r['quality']:.2f})")


# ── analyze ───────────────────────────────────────────────────
def analyze(state: AgentState, config: RunnableConfig) -> dict:
    db, session, policy = _ctx(config)
    results: list[ResultView] = state.get("results", [])
    counts = state.get("event_counts", {})
    satisfied = sorted({r["category"] for r in results if r["passed"]})
    attempted = sorted({r["category"] for r in results})
    missing = [c for c in policy.required_categories if c not in satisfied]
    marginal = sorted({r["category"] for r in results if r["marginal"]})
    a: Assessment = {
        "satisfied": satisfied,
        "missing": missing,
        "attempted": attempted,
        "marginal": marginal,
        "issued": len(session.challenges),
        "retries_used": session.retry_count,
        "confirmations_used": sum(1 for c in session.challenges if c.parameters.get("purpose") == "confirmation"),
        "integrity_violations": sum(r["integrity_violation"] for r in results) + sum(counts.get(t, 0) for t in tools.INTEGRITY_EVENT_TYPES),
        "multi_face_events": counts.get("multiple_faces", 0),
    }
    spoof = tools.analyze_spoof(session, policy)
    face = tools.analyze_face(results)
    parts = [f"satisfied [{', '.join(c for c in satisfied if c in policy.required_categories) or '—'}]", f"missing [{', '.join(missing) or '—'}]"]
    if marginal:
        parts.append(f"marginal [{', '.join(marginal)}]")
    if face["mean_quality"] is not None:
        parts.append(f"mean quality {face['mean_quality']:.2f}")
    parts.append(f"budget {a['issued']}/{policy.max_challenges}, retries {a['retries_used']}/{policy.max_retries}")
    trace = [{"node": "analyze", "message": " · ".join(parts)}]
    if not spoof["available"]:
        trace.append({"node": "analyze", "message": f"Spoof analysis unavailable: {spoof['reason']}"})
    elif spoof["summary"]:
        s = spoof["summary"]
        trace.append({"node": "analyze", "message": f"analyze_spoof → {spoof['state']}: attack score {s['attack_score']:.2f} over {s['frames']} frames (need {policy.min_spoof_frames}, threshold {policy.spoof_attack_threshold:.2f})"})
    else:
        trace.append({"node": "analyze", "message": "analyze_spoof → no anti-spoof frames received yet"})
    return {"assessment": a, "spoof": spoof, "trace": trace}


# ── plan ──────────────────────────────────────────────────────
def rule_based_plan(state: AgentState, policy: Policy) -> Plan:
    a = state["assessment"]
    results = state.get("results", [])

    if state.get("outstanding") and not state.get("force_decision"):
        return {"action": "hold", "rationale": "A challenge is still open — waiting for its evidence"}
    if state.get("force_decision"):
        return {"action": "decide", "rationale": "Completion requested — submitting current evidence"}
    if a["integrity_violations"]:
        return {"action": "decide", "rationale": "Integrity violation recorded — no further evidence can be trusted"}
    spoof = state.get("spoof", {})
    advisory = policy.spoof_enforcement == "advisory"
    # Enforced mode trusts the model enough to stop early on strong attack evidence.
    # Advisory mode keeps collecting liveness evidence and confirms with a texture scan instead.
    if spoof.get("state") == "strong_attack" and not advisory:
        return {"action": "decide", "rationale": f"Strong presentation-attack evidence (score {spoof['summary']['attack_score']:.2f}) — stopping early"}
    if state.get("session_expired"):
        return {"action": "decide", "rationale": "Session expired"}
    if a["issued"] >= policy.max_challenges:
        return {"action": "decide", "rationale": f"Challenge budget of {policy.max_challenges} exhausted"}

    unattempted = [c for c in a["missing"] if c not in a["attempted"]]
    if unattempted:
        cat = secrets.choice(unattempted)  # unpredictable order
        return {"action": "issue_challenge", "category": cat, "purpose": "required",
                "rationale": f"No {cat} evidence yet — issuing a challenge for it"}

    failed_missing = [c for c in a["missing"] if c in a["attempted"]]
    if failed_missing:
        if a["retries_used"] >= policy.max_retries:
            return {"action": "decide", "rationale": f"Retry budget exhausted with {', '.join(failed_missing)} still unsatisfied"}
        cat = failed_missing[0]
        last = [r for r in results if r["category"] == cat][-1]
        if cat == "voice":
            return {"action": "issue_challenge", "category": cat, "purpose": "retry",
                    "guidance": "Allow microphone access, face the camera and read the numbers clearly",
                    "rationale": f"Voice check failed ({last['failure_reason']}) — retrying with fresh digits"}
        if last["quality"] < policy.low_quality:
            return {"action": "issue_challenge", "category": cat, "purpose": "retry",
                    "guidance": "Face a light source and keep your whole face centred in the frame",
                    "rationale": f"{TITLES[last['type']]} failed under poor capture quality ({last['quality']:.2f}) — retrying with guidance"}
        return {"action": "issue_challenge", "category": cat, "purpose": "retry", "exclude_types": [last["type"]],
                "rationale": f"{TITLES[last['type']]} failed with adequate quality — testing {cat} with a different challenge"}

    # Liveness evidence is complete. Is the anti-spoof evidence good enough to judge?
    needs_scan = ("insufficient", "uncertain") + (("attack", "strong_attack") if advisory else ())
    if spoof.get("available") and spoof.get("state") in needs_scan and spoof["scans_used"] < policy.max_spoof_scans:
        why = (f"only {spoof['frames']} of {policy.min_spoof_frames} frames analysed" if spoof["state"] == "insufficient"
               else f"attack score {spoof['summary']['attack_score']:.2f} is in the uncertain band" if spoof["state"] == "uncertain"
               else f"attack score {spoof['summary']['attack_score']:.2f} is high — confirming before reporting")
        return {"action": "request_spoof_analysis", "category": "analysis", "purpose": "analysis",
                "rationale": f"Anti-spoof evidence unresolved ({why}) — requesting a still texture scan"}

    if a["confirmations_used"] < policy.max_confirmations:
        if a["marginal"]:
            cat = a["marginal"][0]
            done = [r["type"] for r in results if r["category"] == cat]
            return {"action": "issue_challenge", "category": cat, "purpose": "confirmation", "exclude_types": done,
                    "rationale": f"{cat} evidence passed only marginally — requesting one confirmation"}
        if a["multi_face_events"]:
            done = [r["type"] for r in results if r["category"] == "head"]
            return {"action": "issue_challenge", "category": "head", "purpose": "confirmation", "exclude_types": done,
                    "rationale": "A second face appeared during the session — requesting a confirmation challenge"}

    return {"action": "decide", "rationale": "All required evidence collected with no open uncertainty"}


def plan(state: AgentState, config: RunnableConfig) -> dict:
    _, _, policy = _ctx(config)
    llm = config["configurable"].get("llm")
    rules_plan = rule_based_plan(state, policy)
    p: Plan = rules_plan
    trace: list[dict] = []

    # Single-safe-action situations are never delegated to the LLM.
    if llm is not None and get_settings().llm_planner and hard_constraint(state, policy) is None:
        options = candidate_options(state, policy)
        recommended = match_option(options, rules_plan)
        if len(options) > 1:
            try:
                p, why = llm_choose(llm, state, policy, options, recommended)
                chosen = next(o for o in options if o["plan"]["action"] == p["action"] and o["plan"].get("category") == p.get("category") and o["plan"].get("purpose") == p.get("purpose"))
                agree = recommended is not None and chosen["id"] == recommended["id"]
                trace.append({"node": "llm", "message": f"AI chose “{chosen['summary']}”"
                              + (f" → {TITLES.get(p['challenge_type'], p['challenge_type'])}" if p.get("challenge_type") else "")
                              + f" ({'agrees with' if agree else 'differs from'} rules): {why}"})
                trace.append({"node": "guard", "message": f"Choice validated against {len(options)} permitted option(s)"})
            except LLMError as e:
                p = rules_plan
                trace.append({"node": "guard", "message": f"AI output rejected or unavailable ({_public(e)}) — using rule-based plan"})

    if p.get("action") not in PERMITTED_ACTIONS:  # final guard, whatever produced the plan
        p = {"action": "decide", "rationale": "Planner proposed a non-permitted action — failing safe to decision"}
    trace.append({"node": "plan", "message": f"{p['action']} — {p['rationale']}"})
    return {"plan": p, "trace": trace}


# ── execute ───────────────────────────────────────────────────
def execute(state: AgentState, config: RunnableConfig) -> dict:
    db, session, policy = _ctx(config)
    p = state["plan"]
    challenge, nonce = tools.generate_challenge(
        db, session, policy,
        category=p["category"], purpose=p["purpose"], rationale=p["rationale"],
        exclude_types=p.get("exclude_types"), guidance=p.get("guidance"),
        challenge_type=p.get("challenge_type"),
    )
    return {
        "challenge": tools.serialize_challenge(challenge, nonce),
        **_step("execute", f"generate_challenge → {TITLES[challenge.challenge_type]} (#{challenge.sequence_number}, {p['purpose']})"),
    }


# ── hold ──────────────────────────────────────────────────────
def hold(state: AgentState, config: RunnableConfig) -> dict:
    return {"challenge": state["outstanding"]}


# ── decide ────────────────────────────────────────────────────
def decide(state: AgentState, config: RunnableConfig) -> dict:
    db, session, policy = _ctx(config)
    history = tools.get_session_history(db, session)
    inp = tools.build_decision_input(session, history, policy)
    d = tools.submit_for_decision(inp)
    fails = [r.title for r in d.rules if r.outcome == "fail"]
    return {"pending_decision": (inp, d), **_step("decide", f"submit_for_decision → {d.status}" + (f" (failed: {', '.join(fails)})" if fails else ""))}


# ── explain ───────────────────────────────────────────────────
def build_explanation(d, results: list[ResultView]) -> str:
    lines = []
    by_cat: dict[str, list[ResultView]] = {}
    for r in results:
        by_cat.setdefault(r["category"], []).append(r)
    if d.status == "PASS_CHECKS":
        lines.append("All required liveness challenges were satisfied.")
    elif d.status == "RETRY":
        lines.append(f"Required evidence is incomplete ({', '.join(d.missing)}); another attempt is appropriate.")
    elif d.status == "INCONCLUSIVE":
        lines.append("The collected evidence is not sufficient to reach a conclusion.")
    else:
        lines.append("This session should be reviewed by a person or verified another way.")
    for cat, rs in by_cat.items():
        ok = [r for r in rs if r["passed"]]
        if ok:
            r = ok[-1]
            lines.append(f"{cat.capitalize()}: {TITLES[r['type']]} satisfied after {len(rs)} attempt(s).")
        else:
            lines.append(f"{cat.capitalize()}: not satisfied — {rs[-1]['failure_reason']}.")
    for rule in d.rules:
        if rule.outcome in ("fail", "warn", "skip"):
            lines.append(f"{rule.title}: {rule.detail}.")
    return " ".join(lines)


def explain(state: AgentState, config: RunnableConfig) -> dict:
    db, session, policy = _ctx(config)
    inp, d = state["pending_decision"]
    results = [{"type": r.challenge_type, "category": r.category, "passed": r.passed, "failure_reason": r.failure_reason} for r in inp.results]
    template = build_explanation(d, results)  # type: ignore[arg-type]
    text, source, note = template, "template", "Explanation generated from rule outcomes (deterministic template)"

    llm = config["configurable"].get("llm")
    if llm is not None and get_settings().llm_explanations:
        try:
            text = llm_explain(llm, d, inp)
            source, note = "llm", f"Explanation written by AI; status {d.status} fixed by the policy engine"
        except LLMError as e:
            note = f"AI explanation rejected or unavailable ({_public(e)}) — using deterministic template"

    payload = tools.record_decision(db, session, inp, d, text, policy, template=template, source=source,
                                    model=llm.model if source == "llm" else None)
    return {"decision": payload, **_step("explain", note)}

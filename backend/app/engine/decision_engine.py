"""Deterministic Risk & Decision Engine (design doc M5).

Layered rules, evaluated in a fixed order. Each rule contributes an outcome and,
optionally, a minimum status. The final status is the most severe of those
minimums — so a failed mandatory check can never be offset by unrelated passes.
No LLM output is an input to this module.
"""

from dataclasses import dataclass, field
from typing import Literal

from app.engine.policy_engine import Policy

Status = Literal["PASS_CHECKS", "RETRY", "INCONCLUSIVE", "ESCALATE"]
Outcome = Literal["pass", "warn", "fail", "skip"]

SEVERITY: dict[Status, int] = {"PASS_CHECKS": 0, "RETRY": 1, "INCONCLUSIVE": 2, "ESCALATE": 3}


@dataclass
class ResultRecord:
    challenge_type: str
    category: str
    passed: bool
    quality: float
    marginal: bool = False
    integrity_violation: bool = False
    failure_reason: str | None = None
    margin: float | None = None


@dataclass
class DecisionInput:
    policy: Policy
    results: list[ResultRecord]
    retries_used: int
    session_expired: bool = False
    integrity_events: int = 0  # server-observed: nonce mismatch, replay, impossible timing
    multi_face_events: int = 0  # client-reported
    claim_mismatches: int = 0  # client said pass, server said fail
    spoof_output: dict | None = None


@dataclass
class RuleOutcome:
    rule: str
    title: str
    outcome: Outcome
    detail: str
    floor: Status | None = None


@dataclass
class Decision:
    status: Status
    rules: list[RuleOutcome] = field(default_factory=list)
    satisfied: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)


def decide(inp: DecisionInput) -> Decision:
    p = inp.policy
    rules: list[RuleOutcome] = []

    # 1 ── Input validity ───────────────────────────────────────
    violations = sum(r.integrity_violation for r in inp.results) + inp.integrity_events
    if violations:
        rules.append(RuleOutcome("R1", "Input validity", "fail", f"{violations} integrity violation(s): evidence was implausible, replayed or unbound to an issued challenge", "ESCALATE"))
    else:
        rules.append(RuleOutcome("R1", "Input validity", "pass", "All evidence bound to issued challenges with valid nonces and plausible values"))

    # 2 ── Mandatory challenge requirements ─────────────────────
    satisfied = sorted({r.category for r in inp.results if r.passed})
    missing = [c for c in p.required_categories if c not in satisfied]
    failed = [r for r in inp.results if not r.passed and not r.integrity_violation]
    if not missing:
        rules.append(RuleOutcome("R2", "Mandatory challenges", "pass", f"Required categories satisfied: {', '.join(p.required_categories)}"))
    else:
        low_q = failed and all(r.quality < p.low_quality for r in failed if r.category in missing)
        if inp.retries_used < p.max_retries and not inp.session_expired:
            floor: Status = "RETRY"
            why = "retry budget remains"
        elif low_q:
            floor = "INCONCLUSIVE"
            why = "failures occurred under poor capture quality"
        else:
            floor = "ESCALATE"
            why = "retry budget exhausted with adequate capture quality"
        rules.append(RuleOutcome("R2", "Mandatory challenges", "fail", f"Unsatisfied: {', '.join(missing)} — {why}", floor))

    # 3 ── Anti-spoofing evidence ───────────────────────────────
    spoof = inp.spoof_output
    frames = int(spoof["frames"]) if spoof else 0
    advisory = p.spoof_enforcement == "advisory"
    mode = " [advisory — model not yet calibrated for this camera pipeline]" if advisory else ""
    if not p.spoof_model_available:
        rules.append(RuleOutcome("R3", "Anti-spoofing", "skip", "No anti-spoofing model deployed — this result covers liveness challenges only"))
    elif spoof is None or frames < p.min_spoof_frames:
        detail = f"Only {frames} of {p.min_spoof_frames} required frames were analysed by the anti-spoof model{mode}"
        if p.require_spoof_evidence and not advisory:
            rules.append(RuleOutcome("R3", "Anti-spoofing", "fail", detail, "INCONCLUSIVE"))
        else:
            rules.append(RuleOutcome("R3", "Anti-spoofing", "warn", detail))
    else:
        score = float(spoof["attack_score"])
        ratio = float(spoof.get("attack_frame_ratio", 0))
        stats = f"attack score {score:.2f} over {frames} frames ({ratio:.0%} of frames flagged)"
        if score >= p.spoof_attack_threshold:
            if advisory:
                rules.append(RuleOutcome("R3", "Anti-spoofing", "fail", f"Possible presentation attack: {stats} ≥ threshold {p.spoof_attack_threshold:.2f} — human review advised{mode}", "INCONCLUSIVE"))
            else:
                rules.append(RuleOutcome("R3", "Anti-spoofing", "fail", f"Presentation-attack evidence: {stats} ≥ threshold {p.spoof_attack_threshold:.2f}", "ESCALATE"))
        elif score >= p.spoof_uncertain_low:
            detail = f"Unresolved: {stats} lies in the uncertain band [{p.spoof_uncertain_low:.2f}, {p.spoof_attack_threshold:.2f}){mode}"
            rules.append(RuleOutcome("R3", "Anti-spoofing", "warn", detail, None if advisory else "INCONCLUSIVE"))
        else:
            rules.append(RuleOutcome("R3", "Anti-spoofing", "pass", f"No attack indicated: {stats}, below {p.spoof_uncertain_low:.2f} (uncalibrated threshold){mode}"))

    # 4 ── Quality & uncertainty ────────────────────────────────
    passed = [r for r in inp.results if r.passed]
    mean_q = sum(r.quality for r in inp.results) / len(inp.results) if inp.results else 0.0
    marginal = [r for r in passed if r.marginal]
    if not inp.results:
        rules.append(RuleOutcome("R4", "Quality & uncertainty", "fail", "No challenge evidence was collected", "INCONCLUSIVE"))
    elif mean_q < p.low_quality:
        rules.append(RuleOutcome("R4", "Quality & uncertainty", "warn", f"Mean capture quality {mean_q:.2f} is below {p.low_quality:.2f}", "INCONCLUSIVE"))
    elif marginal:
        rules.append(RuleOutcome("R4", "Quality & uncertainty", "warn", f"Marginal evidence in: {', '.join(sorted({r.category for r in marginal}))} (mean quality {mean_q:.2f})"))
    else:
        rules.append(RuleOutcome("R4", "Quality & uncertainty", "pass", f"Mean capture quality {mean_q:.2f}; no marginal passes"))

    # 5 ── Session integrity & final policy ─────────────────────
    if inp.multi_face_events >= p.max_multi_face_events:
        rules.append(RuleOutcome("R5", "Session integrity", "fail", f"Multiple faces reported {inp.multi_face_events} times (limit {p.max_multi_face_events})", "ESCALATE"))
    elif inp.session_expired and missing:
        rules.append(RuleOutcome("R5", "Session integrity", "fail", "Session expired before required evidence was collected", "INCONCLUSIVE"))
    elif inp.claim_mismatches:
        rules.append(RuleOutcome("R5", "Session integrity", "warn", f"{inp.claim_mismatches} client pass claim(s) contradicted by server validation"))
    else:
        rules.append(RuleOutcome("R5", "Session integrity", "pass", f"Single-subject session; {inp.multi_face_events} multi-face report(s)"))

    floors = [r.floor for r in rules if r.floor]
    status: Status = max(floors, key=lambda s: SEVERITY[s]) if floors else "PASS_CHECKS"
    return Decision(status=status, rules=rules, satisfied=satisfied, missing=missing)

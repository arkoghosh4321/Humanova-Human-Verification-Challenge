"""Display-only risk score (0 = low risk, 100 = high).

This number is for the dashboard. It is NOT used for the decision and is NOT
calibrated — thresholds must be validated on genuine and attack samples first.
"""

from app.engine.decision_engine import DecisionInput


def risk_score(inp: DecisionInput) -> float:
    if not inp.results:
        return 100.0
    n = len(inp.results)
    fail_ratio = sum(not r.passed for r in inp.results) / n
    mean_quality = sum(r.quality for r in inp.results) / n
    marginal_ratio = sum(r.marginal for r in inp.results) / n
    violations = sum(r.integrity_violation for r in inp.results) + inp.integrity_events

    score = 45 * fail_ratio + 20 * (1 - mean_quality) + 10 * marginal_ratio
    score += min(15, 5 * inp.multi_face_events) + (40 if violations else 0)
    if inp.spoof_output is not None:
        score += 30 * float(inp.spoof_output.get("attack_score", 0))
    return round(min(100.0, max(0.0, score)), 1)


def challenge_score(inp: DecisionInput) -> float:
    return round(sum(r.passed for r in inp.results) / len(inp.results), 3) if inp.results else 0.0


def quality_score(inp: DecisionInput) -> float:
    return round(sum(r.quality for r in inp.results) / len(inp.results), 3) if inp.results else 0.0

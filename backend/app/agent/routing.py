from typing import Literal

from app.agent.state import AgentState


def route_after_plan(state: AgentState) -> Literal["execute", "decide", "hold"]:
    action = state["plan"]["action"]
    if action in ("issue_challenge", "request_spoof_analysis"):
        return "execute"
    if action == "hold":
        return "hold"
    return "decide"

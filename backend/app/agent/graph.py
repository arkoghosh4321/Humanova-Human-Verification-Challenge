"""The verification agent as a LangGraph state machine.

One invocation = one bounded agent step. Every path ends at END after at most
seven nodes, so there are no open-ended loops; the "loop" across challenges
happens one HTTP request at a time, with all state re-read from the database.

    START → observe → evaluate → analyze → plan ─┬→ execute ──────────→ END
                                                 ├→ hold ─────────────→ END
                                                 └→ decide → explain ─→ END
"""

from functools import lru_cache

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.agent import nodes
from app.agent.routing import route_after_plan
from app.agent.state import AgentState
from app.database.models import VerificationSession
from app.engine.policy_engine import DEFAULT_POLICY, Policy


@lru_cache
def build_graph():
    g = StateGraph(AgentState)
    for name in ("observe", "evaluate", "analyze", "plan", "execute", "hold", "decide", "explain"):
        g.add_node(name, getattr(nodes, name))
    g.add_edge(START, "observe")
    g.add_edge("observe", "evaluate")
    g.add_edge("evaluate", "analyze")
    g.add_edge("analyze", "plan")
    g.add_conditional_edges("plan", route_after_plan, {"execute": "execute", "hold": "hold", "decide": "decide"})
    g.add_edge("execute", END)
    g.add_edge("hold", END)
    g.add_edge("decide", "explain")
    g.add_edge("explain", END)
    return g.compile()


def run_agent_step(db: Session, session: VerificationSession, *, force_decision: bool = False, policy: Policy = DEFAULT_POLICY) -> AgentState:
    graph = build_graph()
    state: AgentState = graph.invoke(
        {"session_id": session.id, "force_decision": force_decision, "trace": []},
        config={"configurable": {"db": db, "session": session, "policy": policy}, "recursion_limit": 12},
    )
    db.commit()
    return state

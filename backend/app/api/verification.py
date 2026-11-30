from fastapi import APIRouter

from app.schemas.challenge import EvidenceAck, EvidenceIn
from app.schemas.verification import AgentStepOut, DecisionOut, VerificationReport
from app.security.authentication import DbDep, SessionDep
from app.services import verification_service

router = APIRouter(prefix="/sessions", tags=["verification"])


@router.post("/{session_id}/evidence", response_model=EvidenceAck)
def submit_evidence(body: EvidenceIn, session: SessionDep, db: DbDep) -> EvidenceAck:
    """Feature summary for one challenge. Re-validated server-side; the client's pass claim is not trusted."""
    return verification_service.submit_evidence(db, session, body)


@router.post("/{session_id}/agent/next", response_model=AgentStepOut)
def agent_next(session: SessionDep, db: DbDep) -> AgentStepOut:
    """Runs one bounded agent step: next challenge, or a policy decision."""
    return verification_service.agent_step(db, session)


@router.post("/{session_id}/complete", response_model=DecisionOut)
def complete(session: SessionDep, db: DbDep) -> DecisionOut:
    """Forces a decision on the evidence collected so far."""
    step = verification_service.agent_step(db, session, force_decision=True)
    assert step.decision is not None
    return step.decision


@router.get("/{session_id}/result", response_model=VerificationReport)
def result(session: SessionDep) -> VerificationReport:
    return verification_service.build_report(session)

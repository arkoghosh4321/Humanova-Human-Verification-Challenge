from fastapi import APIRouter

from app.schemas.challenge import EvidenceIn
from app.schemas.monitoring import MonitorStatus, ProctorEventIn
from app.security.authentication import DbDep, SessionDep
from app.services import monitoring_service

router = APIRouter(prefix="/sessions", tags=["monitoring"])


@router.post("/{session_id}/monitor/start", response_model=MonitorStatus)
def start(session: SessionDep, db: DbDep) -> MonitorStatus:
    """Begin continuous monitoring. Allowed only after a PASS_CHECKS decision."""
    return monitoring_service.start(db, session)


@router.post("/{session_id}/monitor/events", response_model=MonitorStatus)
def event(body: ProctorEventIn, session: SessionDep, db: DbDep) -> MonitorStatus:
    """Report one suspicious behaviour. The server scores it and returns the action to take."""
    return monitoring_service.record_event(db, session, body)


@router.post("/{session_id}/monitor/spot-check", response_model=MonitorStatus)
def spot_check(body: EvidenceIn, session: SessionDep, db: DbDep) -> MonitorStatus:
    """Answer to a surprise live check. Re-validated server-side; failure or no answer flags the session."""
    return monitoring_service.submit_spot_check(db, session, body)


@router.post("/{session_id}/monitor/end", response_model=MonitorStatus)
def end(session: SessionDep, db: DbDep) -> MonitorStatus:
    return monitoring_service.end(db, session)

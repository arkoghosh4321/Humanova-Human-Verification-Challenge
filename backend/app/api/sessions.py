from fastapi import APIRouter, Request, status

from app.config import get_settings
from app.schemas.session import SessionCreated, SessionState
from app.schemas.verification import AgentStepOut
from app.security.authentication import DbDep, SessionDep
from app.security.rate_limit import limiter
from app.services import session_service, verification_service

router = APIRouter(prefix="/sessions", tags=["sessions"])


@router.post("", response_model=SessionCreated, status_code=status.HTTP_201_CREATED)
def create_session(request: Request, db: DbDep) -> SessionCreated:
    ip = request.client.host if request.client else "unknown"
    limiter.check(f"create:{ip}", get_settings().create_session_per_minute)
    return session_service.create_session(db, ip)


@router.get("/{session_id}", response_model=SessionState)
def get_session(session: SessionDep) -> SessionState:
    return session_service.session_state(session)


@router.post("/{session_id}/start", response_model=AgentStepOut)
def start_session(session: SessionDep, db: DbDep) -> AgentStepOut:
    """Starts verification and runs the first agent step, which issues the first challenge."""
    return verification_service.start_session(db, session)

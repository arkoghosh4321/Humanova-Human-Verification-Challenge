from fastapi import APIRouter, HTTPException, status

from app.agent.tools import audit
from app.schemas.session import ClientEventIn
from app.security.authentication import DbDep, SessionDep

router = APIRouter(prefix="/sessions", tags=["events"])


@router.post("/{session_id}/events", status_code=status.HTTP_202_ACCEPTED)
def submit_event(body: ClientEventIn, session: SessionDep, db: DbDep) -> dict:
    """Client-observed presence events. Stored with origin=client: they are claims, not facts."""
    if session.status not in ("created", "active", "monitoring"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Session is not accepting events")
    audit(db, session.id, body.event_type, dict(body.metadata), origin="client")
    db.commit()
    return {"accepted": True}

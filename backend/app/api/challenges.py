from fastapi import APIRouter, HTTPException, status

from app.agent.tools import serialize_challenge
from app.schemas.challenge import ChallengeOut
from app.security.authentication import SessionDep
from app.security.nonce import as_utc, utcnow

router = APIRouter(prefix="/sessions", tags=["challenges"])


@router.get("/{session_id}/challenge", response_model=ChallengeOut)
def current_challenge(session: SessionDep) -> ChallengeOut:
    """The open challenge, without its nonce (the nonce is only ever shown at issue time)."""
    now = utcnow()
    for c in reversed(session.challenges):
        if c.status == "issued" and as_utc(c.expires_at) > now:
            return ChallengeOut(**serialize_challenge(c, None))
    raise HTTPException(status.HTTP_404_NOT_FOUND, "No open challenge")

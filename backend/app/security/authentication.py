from typing import Annotated

from fastapi import Depends, Header, HTTPException, Path, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.connection import get_db
from app.database.models import VerificationSession
from app.security.nonce import as_utc, utcnow, verify_secret
from app.security.rate_limit import limiter


def require_session(
    session_id: Annotated[str, Path(min_length=36, max_length=36)],
    authorization: Annotated[str | None, Header()] = None,
    db: Session = Depends(get_db),
) -> VerificationSession:
    """Resolves the session and proves the caller holds its short-lived bearer credential.

    The credential is scoped to exactly one session; unknown session and wrong
    credential produce the same 404 so session IDs cannot be probed.
    """
    not_found = HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing session credential")

    session = db.get(VerificationSession, session_id)
    if session is None or not verify_secret(authorization.removeprefix("Bearer "), session.nonce_hash):
        raise not_found

    limiter.check(f"session:{session_id}", get_settings().session_requests_per_minute)

    if session.status in ("created", "active", "monitoring") and as_utc(session.expires_at) < utcnow():
        session.status = "expired"
        db.commit()
    return session


SessionDep = Annotated[VerificationSession, Depends(require_session)]
DbDep = Annotated[Session, Depends(get_db)]

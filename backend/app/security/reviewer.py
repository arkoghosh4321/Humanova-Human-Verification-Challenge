import hmac
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status

from app.config import get_settings
from app.security.rate_limit import limiter


def require_reviewer(request: Request, x_reviewer_key: Annotated[str | None, Header()] = None) -> None:
    """Reviewer access: a server-side secret, never the candidate's session key."""
    s = get_settings()
    ip = request.client.host if request.client else "unknown"
    # Count every attempt (right or wrong) so the key can't be brute-forced.
    limiter.check(f"reviewer:{ip}", s.reviewer_requests_per_minute)
    if not s.reviewer_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Reviewer access is not configured (set HG_REVIEWER_KEY)")
    if not x_reviewer_key or not hmac.compare_digest(x_reviewer_key.encode(), s.reviewer_key.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid reviewer key")


ReviewerDep = Annotated[None, Depends(require_reviewer)]

from datetime import timedelta

from sqlalchemy.orm import Session

from app.agent.tools import audit
from app.config import get_settings
from app.database.models import VerificationSession
from app.engine.policy_engine import DEFAULT_POLICY
from app.llm.client import llm_status
from app.schemas.session import SessionCreated, SessionState
from app.security.nonce import as_utc, generate_secret, hash_secret, utcnow


def create_session(db: Session, client_ip: str) -> SessionCreated:
    token = generate_secret()
    session = VerificationSession(
        nonce_hash=hash_secret(token),
        expires_at=utcnow() + timedelta(seconds=get_settings().session_ttl_seconds),
    )
    db.add(session)
    db.flush()
    # Store only a coarse network hint, never a full IP, to limit personal data.
    audit(db, session.id, "session_created", {"net": ".".join(client_ip.split(".")[:2]) + ".x.x" if "." in client_ip else "n/a"})
    db.commit()
    return SessionCreated(
        session_id=session.id, session_token=token, expires_at=as_utc(session.expires_at),
        policy={**DEFAULT_POLICY.summary(), "llm": llm_status()},
    )


def session_state(session: VerificationSession) -> SessionState:
    return SessionState(
        session_id=session.id,
        status=session.status,
        created_at=as_utc(session.created_at),
        expires_at=as_utc(session.expires_at),
        challenges_issued=len(session.challenges),
        retries_used=session.retry_count,
    )

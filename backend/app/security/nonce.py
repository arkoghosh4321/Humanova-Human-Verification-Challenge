import hashlib
import hmac
import secrets
from datetime import datetime, timezone


def generate_secret() -> str:
    """256-bit URL-safe random value, used for session credentials and challenge nonces."""
    return secrets.token_urlsafe(32)


def hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def verify_secret(value: str, expected_hash: str) -> bool:
    return hmac.compare_digest(hash_secret(value), expected_hash)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(dt: datetime) -> datetime:
    """SQLite drops tzinfo on read; treat naive timestamps as UTC."""
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

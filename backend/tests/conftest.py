import os
import sys
import tempfile
from pathlib import Path

# Isolated database per test run — must be set before the app is imported.
_tmp = tempfile.mkdtemp()
# HG_TEST_DATABASE_URL lets the same suite run against PostgreSQL (e.g. a throwaway Docker container).
os.environ["HG_DATABASE_URL"] = os.environ.get("HG_TEST_DATABASE_URL") or f"sqlite:///{Path(_tmp) / 'test.db'}"
# Never call the real Gemini API from tests, even if backend/.env holds a key
# (environment variables take precedence over the .env file). LLM tests inject a fake.
os.environ["HG_GEMINI_API_KEY"] = ""
# Deterministic tests: no background cleanup thread; a known reviewer key.
os.environ["HG_RETENTION_SCHEDULER"] = "false"
os.environ["HG_REVIEWER_KEY"] = "test-reviewer-key"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.security.rate_limit import limiter  # noqa: E402


@pytest.fixture
def client():
    limiter.reset()
    with TestClient(app) as c:
        yield c

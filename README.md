# HumanGuard AI

Adaptive agentic human verification and presentation-attack detection.
Camera frames are analysed in the browser; the server receives only compact evidence summaries.

```
frontend/   React · Vite · TypeScript · Tailwind · MediaPipe   (perception, challenge execution)
backend/    FastAPI · LangGraph · SQLAlchemy                    (sessions, agent, policy engine)
```

## Run it

```powershell
# backend — http://localhost:8000/docs
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\uvicorn app.main:app --reload --port 8000

# frontend — http://localhost:5173
cd frontend
npm install
npm run dev
```

Tests: `cd backend; .\.venv\Scripts\python -m pytest -q` and `cd frontend; npm run build`.

## How a session flows

1. `POST /api/v1/sessions` → session ID + short-lived bearer credential (only its hash is stored).
2. `POST /sessions/{id}/start` → first LangGraph agent step issues a challenge with a one-time nonce.
3. The browser runs the challenge locally and posts an evidence summary to `/evidence`.
   The server **re-validates the metrics itself**; the client's pass claim is recorded but not trusted.
4. `POST /sessions/{id}/agent/next` → agent observes → evaluates → analyses → plans, then either
   issues another challenge (missing / failed / marginal evidence) or asks the policy engine to decide.
5. The deterministic policy engine (`backend/app/engine/decision_engine.py`) returns
   `PASS_CHECKS | RETRY | INCONCLUSIVE | ESCALATE` with per-rule reasons. No LLM is involved in the decision.

If the backend is unreachable, the console falls back to local rules and labels the result provisional.

## Database: migrations, retention and review

- **Migrations (Alembic):** the schema lives in `backend/app/database/models.py`; every change is a numbered file in
  `backend/app/database/migrations/versions/`. The server applies pending migrations on startup, keeping existing data.
  After editing `models.py`: `cd backend; .\.venv\Scripts\alembic revision --autogenerate -m "what changed"`, review the
  generated file, restart. A test fails if models and migrations ever disagree.
- **Retention:** sessions older than `HG_RETENTION_DAYS` (default 30) are deleted with all their records by a job that
  runs on startup and every hour. Sessions awaiting human review are kept. Each run is logged with counts only.
- **Human review:** an ESCALATE verdict or FLAGGED monitoring marks a session *pending review*. An examiner records
  *cleared* or *confirmed* (with name and note) on the report page using `HG_REVIEWER_KEY` — never the candidate's
  session key. The system's verdict is kept unchanged next to the human decision. Reviewer API: `/api/v1/review/...`.

## Optional: Gemini in the agent

Put `HG_GEMINI_API_KEY=<key>` in `backend/.env` and restart the backend. Then:

- **Planning:** when several next steps are permitted, Gemini chooses one (and the challenge type), with a reason.
  Situations with a single safe action (open challenge, tampering, budget or session exhausted) never reach the LLM.
  Every choice is validated against the permitted list; anything else falls back to the rule-based planner.
- **Explanations:** Gemini words the decision explanation. The status is fixed beforehand by the policy engine;
  text that names a different status is rejected and the deterministic template is used. Both versions are stored.
- **Privacy:** Gemini receives structured evidence only (challenge names, pass/fail, quality, scores) — no images,
  audio, session IDs or credentials.

Without a key, or when Gemini is slow or unavailable, everything runs on deterministic rules.

## Known limits

- No anti-spoofing model yet (Milestone 4) — decisions state this explicitly (rule R3).
- Thresholds are uncalibrated starting points; the risk score is display-only.
- A modified client can fabricate evidence summaries. Nonces, timing checks and plausibility
  validation raise the bar but do not make the browser trustworthy.

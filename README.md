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

## Known limits

- No anti-spoofing model yet (Milestone 4) — decisions state this explicitly (rule R3).
- Thresholds are uncalibrated starting points; the risk score is display-only.
- A modified client can fabricate evidence summaries. Nonces, timing checks and plausibility
  validation raise the bar but do not make the browser trustworthy.

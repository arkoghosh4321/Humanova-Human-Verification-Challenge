from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import challenges, events, monitoring, sessions, verification
from app.config import get_settings
from app.database.connection import init_db
from app.llm.client import llm_status


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="HumanGuard API", version="0.2.0", lifespan=lifespan)

# CORS limits which browsers may call us; it is NOT authentication.
# Every session route additionally requires the session's bearer credential.
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)

api = APIRouter(prefix="/api/v1")
api.include_router(sessions.router)
api.include_router(challenges.router)
api.include_router(events.router)
api.include_router(verification.router)
api.include_router(monitoring.router)


@api.get("/health", tags=["health"])
def health() -> dict:
    return {"status": "ok", "llm": llm_status()}


app.include_router(api)

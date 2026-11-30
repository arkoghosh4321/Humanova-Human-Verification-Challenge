"""Minimal Gemini client over the REST API (no SDK dependency).

Every call is bounded by a timeout, and a failure trips a short circuit breaker
so an unreachable API doesn't add a timeout to every agent step. Callers must
always have a deterministic fallback — the LLM is an assistant, never required.
"""

import json
import re
import time
from functools import lru_cache
from typing import Protocol

import httpx

from app.config import get_settings

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
BREAKER_SECONDS = 60


class LLMError(Exception):
    pass


class LLMClient(Protocol):
    model: str

    def generate_json(self, system: str, prompt: str) -> dict: ...


def _parse_json(text: str) -> dict:
    # Models occasionally wrap JSON in ``` fences despite the JSON mime type.
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise LLMError("LLM returned JSON that is not an object")
    return data


class _Retryable(LLMError):
    """Overload / rate limit / timeout — worth trying the fallback model."""


# 429 rate limit, 500/503 overload ("high demand"), 504 deadline.
RETRYABLE_STATUS = {429, 500, 503, 504}


class GeminiClient:
    def __init__(self, api_key: str, model: str, timeout_s: float, fallback_model: str | None = None) -> None:
        self.models = [m for m in (model, fallback_model) if m]
        self.model = model  # the model that answered most recently (shown in traces)
        self._key = api_key
        self._timeout = timeout_s
        self._open_until = 0.0

    def _call(self, model: str, body: dict) -> dict:
        try:
            r = httpx.post(
                GEMINI_URL.format(model=model),
                headers={"x-goog-api-key": self._key, "Content-Type": "application/json"},
                json=body,
                timeout=self._timeout,
            )
        except httpx.TimeoutException as e:
            raise _Retryable(f"{model} timed out after {self._timeout:.0f} s") from e
        except httpx.LocalProtocolError as e:
            # Raised before sending, e.g. a key with spaces/line breaks. Its text can contain the
            # header value — i.e. the API key — so it is never included in our message.
            raise LLMError("invalid API key format (check for spaces or line breaks)") from e
        except httpx.HTTPError as e:
            # Transport errors: report the type only; exception text may echo request details.
            raise LLMError(f"network error ({type(e).__name__})") from e
        if r.status_code in RETRYABLE_STATUS:
            raise _Retryable(f"{model} HTTP {r.status_code} (overloaded or rate-limited)")
        if r.status_code != 200:
            raise LLMError(f"{model} HTTP {r.status_code}: {r.text[:160]}")
        try:
            cand = r.json()["candidates"][0]
            if cand.get("finishReason") not in (None, "STOP"):
                raise LLMError(f"{model} stopped early ({cand.get('finishReason')})")
            return _parse_json("".join(p.get("text", "") for p in cand["content"]["parts"]))
        except (KeyError, IndexError, ValueError) as e:
            raise LLMError(f"{model} returned unusable output ({type(e).__name__})") from e

    def generate_json(self, system: str, prompt: str) -> dict:
        if time.monotonic() < self._open_until:
            raise LLMError("LLM temporarily disabled after a recent failure")
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            # Generous cap: on thinking models, reasoning tokens count toward it and a low cap truncates the JSON.
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2, "maxOutputTokens": 1024},
        }
        errors: list[str] = []
        for model in self.models:
            try:
                result = self._call(model, body)
                self.model = model
                return result
            except _Retryable as e:
                errors.append(str(e))  # overloaded: try the next model
            except LLMError as e:
                errors.append(str(e))
                break  # a real error (bad key, bad request): another model won't help
        self._open_until = time.monotonic() + BREAKER_SECONDS
        raise LLMError("; ".join(errors))


@lru_cache
def get_llm() -> LLMClient | None:
    s = get_settings()
    if not s.gemini_api_key:
        return None
    return GeminiClient(s.gemini_api_key, s.llm_model, s.llm_timeout_s, s.llm_fallback_model)


def llm_status() -> dict:
    s = get_settings()
    on = bool(s.gemini_api_key)
    return {
        "enabled": on, "model": s.llm_model if on else None, "fallback_model": s.llm_fallback_model if on else None,
        "planner": on and s.llm_planner, "explanations": on and s.llm_explanations,
    }

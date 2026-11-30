"""LLM integration: the model may choose among permitted options and word explanations,
but every output is validated and any failure falls back to deterministic rules."""

import json

import pytest

import app.agent.graph as graph_mod
from app.llm.client import LLMError, _parse_json
from tests.test_api_flow import API, answer, new_session


class FakeLLM:
    model = "fake-gemini"

    def __init__(self, plan_fn=None, explain_text=None, fail=False):
        self.plan_fn = plan_fn
        self.explain_text = explain_text
        self.fail = fail
        self.plan_calls: list[dict] = []
        self.explain_calls = 0

    def generate_json(self, system: str, prompt: str) -> dict:
        if self.fail:
            raise LLMError("simulated outage")
        data = json.loads(prompt)
        if "planning component" in system:
            self.plan_calls.append(data)
            return self.plan_fn(data) if self.plan_fn else {"option_id": data["options"][0]["option_id"], "challenge_type": None, "rationale": "first option"}
        self.explain_calls += 1
        return {"explanation": self.explain_text or f"The policy engine returned {data['status']} after reviewing all evidence."}


@pytest.fixture
def use_llm(monkeypatch):
    def install(fake):
        monkeypatch.setattr(graph_mod, "get_llm", lambda: fake)
        return fake
    return install


def pick_type(wanted):
    def fn(data):
        for o in data["options"]:
            if wanted in o["allowed_challenge_types"]:
                return {"option_id": o["option_id"], "challenge_type": wanted, "rationale": f"Choosing {wanted} for variety"}
        return {"option_id": data["options"][-1]["option_id"], "challenge_type": None, "rationale": "fallback"}
    return fn


def run(client, sid, h, step):
    while step["action"] == "challenge":
        answer(client, sid, h, step["challenge"])
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    return step


# ── Planner ───────────────────────────────────────────────────
def test_llm_choice_is_used_and_traced(client, use_llm):
    fake = use_llm(FakeLLM(plan_fn=pick_type("look_down")))
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    assert step["challenge"]["type"] == "look_down"
    assert step["challenge"]["rationale"] == "Choosing look_down for variety"
    nodes = [t["node"] for t in step["trace"]]
    assert "llm" in nodes and "guard" in nodes
    # User-visible trace never names the model/vendor.
    assert all("fake-gemini" not in t["message"] for t in step["trace"])
    assert any(t["message"].startswith("AI chose") for t in step["trace"])
    # The LLM saw only permitted options and structured evidence — no session id or token.
    sent = json.dumps(fake.plan_calls[0])
    assert sid not in sent and "nonce" not in sent
    assert {o["description"].split()[-2] for o in fake.plan_calls[0]["options"]} == {"head", "eyes", "tracking", "voice"}


def test_unknown_option_falls_back_to_rules(client, use_llm):
    use_llm(FakeLLM(plan_fn=lambda d: {"option_id": "o99", "challenge_type": None, "rationale": "made up"}))
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    assert step["action"] == "challenge"
    assert any(t["node"] == "guard" and "rejected" in t["message"] and "o99" in t["message"] for t in step["trace"])
    assert step["challenge"]["rationale"].startswith("No ")  # rule-based rationale


def test_challenge_type_outside_option_is_rejected(client, use_llm):
    # Picks the head option but asks for a voice challenge type — not allowed for that option.
    def fn(d):
        head = next(o for o in d["options"] if "turn_left" in o["allowed_challenge_types"])
        return {"option_id": head["option_id"], "challenge_type": "speak_digits", "rationale": "sneaky"}
    use_llm(FakeLLM(plan_fn=fn))
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    assert any("not allowed" in t["message"] for t in step["trace"] if t["node"] == "guard")


def test_llm_outage_falls_back(client, use_llm):
    use_llm(FakeLLM(fail=True))
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    step = run(client, sid, h, step)
    assert step["decision"]["status"] == "PASS_CHECKS"
    assert step["decision"]["explanation_source"] == "template"


def test_hard_constraints_never_reach_the_llm(client, use_llm):
    fake = use_llm(FakeLLM())
    sid, h = new_session(client)
    client.post(f"{API}/sessions/{sid}/start", headers=h)
    calls = len(fake.plan_calls)
    held = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()  # challenge still open → hold
    assert held["action"] == "challenge"
    assert len(fake.plan_calls) == calls


def test_llm_cannot_skip_required_evidence(client, use_llm):
    # Always tries to pick "decide" — it is simply never offered while evidence is missing.
    def fn(d):
        dec = [o for o in d["options"] if "policy engine" in o["description"]]
        return {"option_id": (dec or d["options"])[0]["option_id"], "challenge_type": None, "rationale": "finish fast"}
    use_llm(FakeLLM(plan_fn=fn))
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    types = []
    while step["action"] == "challenge":
        types.append(step["challenge"]["category"])
        answer(client, sid, h, step["challenge"])
        step = client.post(f"{API}/sessions/{sid}/agent/next", headers=h).json()
    assert set(types) >= {"head", "eyes", "tracking", "voice"}
    assert step["decision"]["status"] == "PASS_CHECKS"


# ── Explanations ─────────────────────────────────────────────
def test_llm_explanation_used_with_template_kept(client, use_llm):
    use_llm(FakeLLM())
    sid, h = new_session(client)
    step = run(client, sid, h, client.post(f"{API}/sessions/{sid}/start", headers=h).json())
    d = step["decision"]
    assert d["explanation_source"] == "llm" and d["explanation_model"] == "fake-gemini"
    assert "PASS_CHECKS" in d["explanation"]
    assert d["explanation_template"].startswith("All required liveness challenges")


def test_explanation_naming_another_status_is_rejected(client, use_llm):
    use_llm(FakeLLM(explain_text="The evidence suggests PASS_CHECKS but a reviewer might ESCALATE this session anyway."))
    sid, h = new_session(client)
    step = run(client, sid, h, client.post(f"{API}/sessions/{sid}/start", headers=h).json())
    d = step["decision"]
    assert d["status"] == "PASS_CHECKS" and d["explanation_source"] == "template"
    assert any("different status" in t["message"] for t in step["trace"] if t["node"] == "explain")


def test_no_api_key_means_rules_only(client):
    sid, h = new_session(client)
    step = client.post(f"{API}/sessions/{sid}/start", headers=h).json()
    assert not any(t["node"] in ("llm", "guard") for t in step["trace"])
    assert client.get(f"{API}/health").json()["llm"]["enabled"] is False


# ── Gemini client: model fallback and truncation (HTTP simulated) ──
import httpx  # noqa: E402

from app.llm import client as client_mod  # noqa: E402


def _resp(status, text='{"ok": true}', finish="STOP"):
    body = {"candidates": [{"finishReason": finish, "content": {"parts": [{"text": text}]}}]} if status == 200 else {"error": {"message": "x"}}
    return httpx.Response(status, json=body, request=httpx.Request("POST", "https://example.test"))


def _install(monkeypatch, by_model):
    calls = []

    def fake_post(url, **kw):
        model = url.split("/models/")[1].split(":")[0]
        calls.append(model)
        r = by_model[model]
        if isinstance(r, Exception):
            raise r
        return r
    monkeypatch.setattr(client_mod.httpx, "post", fake_post)
    return calls


def test_overloaded_primary_falls_back_to_secondary(monkeypatch):
    calls = _install(monkeypatch, {"lite": _resp(503), "flash": _resp(200)})
    c = client_mod.GeminiClient("k", "lite", 5, "flash")
    assert c.generate_json("s", "p") == {"ok": True}
    assert calls == ["lite", "flash"] and c.model == "flash"


def test_timeout_falls_back(monkeypatch):
    _install(monkeypatch, {"lite": httpx.ReadTimeout("slow"), "flash": _resp(200)})
    assert client_mod.GeminiClient("k", "lite", 5, "flash").generate_json("s", "p") == {"ok": True}


def test_bad_request_does_not_try_fallback(monkeypatch):
    calls = _install(monkeypatch, {"lite": _resp(400), "flash": _resp(200)})
    with pytest.raises(LLMError):
        client_mod.GeminiClient("k", "lite", 5, "flash").generate_json("s", "p")
    assert calls == ["lite"]


def test_truncated_output_is_rejected_and_trips_breaker(monkeypatch):
    calls = _install(monkeypatch, {"lite": _resp(200, text='{"explanation": "cut', finish="MAX_TOKENS")})
    c = client_mod.GeminiClient("k", "lite", 5)
    with pytest.raises(LLMError, match="stopped early"):
        c.generate_json("s", "p")
    with pytest.raises(LLMError, match="temporarily disabled"):
        c.generate_json("s", "p")
    assert calls == ["lite"]  # breaker: no second network call


def test_pasted_key_whitespace_is_stripped():
    from app.config import Settings
    s = Settings(gemini_api_key='  "AQ.example-key-123"\n', reviewer_key=" example reviewer key \r\n")
    assert s.gemini_api_key == "AQ.example-key-123"
    assert s.reviewer_key == "example reviewer key"


def test_malformed_key_never_appears_in_errors():
    """A key with a line break makes httpx refuse the header; the key must not leak into any message."""
    secret = "AQ.SuperSecretKeyValue1234567890abcdef"
    c = client_mod.GeminiClient(secret + "\n", "lite", 5)  # bypasses Settings stripping on purpose
    with pytest.raises(LLMError) as exc:
        c.generate_json("s", "p")
    assert secret not in str(exc.value) and "SuperSecret" not in str(exc.value)
    assert "invalid API key format" in str(exc.value)


def test_public_trace_redacts_token_like_strings():
    from app.agent.nodes import _public
    msg = _public(LLMError("Illegal header value b'AQ.FakeKeyForTestsOnly0000000000abcd'"))
    assert "FakeKey" not in msg and "[redacted]" in msg


def test_parse_json_strips_code_fences():
    assert _parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    with pytest.raises(LLMError):
        _parse_json("[1, 2]")

"""Thin, swappable LLM client for TeachMate AI.

Providers: Anthropic Claude (default) or OpenAI-compatible APIs.
If no API key is configured the app runs in Demo mode and the agents
return clearly labelled sample outputs instead of calling a model.
"""
import json
import os
import re

import requests

TIMEOUT = 90


class AIError(Exception):
    pass


def _fail(r):
    """Raise with the provider's own error text (never includes the key)."""
    try:
        body = r.json()
        err = body[0] if isinstance(body, list) else body
        msg = (err.get("error") or {}).get("message") or str(err)[:300]
    except Exception:
        msg = r.text[:300]
    raise AIError(f"AI service error {r.status_code}: {msg}")


def provider():
    return os.getenv("AI_PROVIDER", "anthropic").lower()


def is_configured():
    return bool(os.getenv("AI_API_KEY"))


GEMINI_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash"]
_no_reasoning_param = set()  # models that reject reasoning_effort
_working_model = {}


def _model_problem(exc):
    text = str(exc).lower()
    return any(w in text for w in ("model", "not found", "no longer", "not available", "unsupported", "access")) \
        and not any(w in text for w in ("api key", "api_key", "quota", "rate"))


def _openai_call(base, key, model, system, prompt, max_tokens):
    payload = {"model": model, "max_tokens": max_tokens,
               "messages": [{"role": "system", "content": system},
                            {"role": "user", "content": prompt}]}
    gemini = "generativelanguage.googleapis.com" in base
    if gemini and model not in _no_reasoning_param:
        # Turn "thinking" off: much faster, and these structured tasks do not need it.
        payload["reasoning_effort"] = os.getenv("AI_REASONING", "none")
    r = requests.post(f"{base}/chat/completions", headers={"Authorization": f"Bearer {key}"},
                      json=payload, timeout=TIMEOUT)
    if r.status_code == 400 and "reasoning_effort" in payload and any(
            w in r.text.lower() for w in ("reasoning", "thinking", "budget")):
        _no_reasoning_param.add(model)  # this model insists on thinking: ask again without the option
        return _openai_call(base, key, model, system, prompt, max_tokens)
    if r.status_code != 200:
        _fail(r)
    content = (r.json().get("choices") or [{}])[0].get("message", {}).get("content")
    if not content:
        raise AIError("The AI returned an empty answer")
    return content


def generate(system, prompt, max_tokens=6000):
    """Send one request to the configured model and return its text."""
    key = os.getenv("AI_API_KEY", "").strip()
    if not key:
        raise AIError("No AI_API_KEY configured")
    if provider() == "openai":
        base = os.getenv("AI_BASE_URL", "https://api.openai.com/v1").strip().rstrip("/")
        wanted = os.getenv("AI_MODEL", "gpt-4o-mini").strip()
        models = [wanted]
        if "generativelanguage.googleapis.com" in base:
            # Google retires model names often: if the chosen one is refused, try current ones.
            models = [_working_model.get(base, wanted)] + [m for m in [wanted] + GEMINI_FALLBACKS if m != _working_model.get(base, wanted)]
        last = None
        for model in models:
            try:
                text = _openai_call(base, key, model, system, prompt, max_tokens)
                _working_model[base] = model
                return text
            except AIError as exc:
                last = exc
                if not _model_problem(exc):
                    raise
        raise last

    model = os.getenv("AI_MODEL", "claude-sonnet-5-5").strip()
    r = requests.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": key, "anthropic-version": "2023-06-01",
                 "content-type": "application/json"},
        json={"model": model, "max_tokens": max_tokens, "system": system,
              "messages": [{"role": "user", "content": prompt}]},
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        _fail(r)
    data = r.json()
    return "".join(b.get("text", "") for b in data.get("content", []))


def active_model():
    base = os.getenv("AI_BASE_URL", "").strip().rstrip("/")
    return _working_model.get(base) or os.getenv("AI_MODEL", "")


def extract_json(text):
    """Pull the first JSON object out of a model reply."""
    if not text:
        raise AIError("The AI returned an empty answer")
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise AIError("The AI did not return JSON")
    return json.loads(text[start:end + 1])

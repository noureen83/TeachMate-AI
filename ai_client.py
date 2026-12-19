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


def provider():
    return os.getenv("AI_PROVIDER", "anthropic").lower()


def is_configured():
    return bool(os.getenv("AI_API_KEY"))


def generate(system, prompt, max_tokens=4000):
    """Send one request to the configured model and return its text."""
    key = os.getenv("AI_API_KEY")
    if not key:
        raise AIError("No AI_API_KEY configured")
    if provider() == "openai":
        model = os.getenv("AI_MODEL", "gpt-4o-mini")
        base = os.getenv("AI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
        r = requests.post(
            f"{base}/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": model, "max_tokens": max_tokens,
                  "messages": [{"role": "system", "content": system},
                               {"role": "user", "content": prompt}]},
            timeout=TIMEOUT,
        )
        if r.status_code != 200:
            raise AIError(f"AI service error {r.status_code}")
        return r.json()["choices"][0]["message"]["content"]

    model = os.getenv("AI_MODEL", "claude-sonnet-5-5")
    r = requests.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": key, "anthropic-version": "2023-06-01",
                 "content-type": "application/json"},
        json={"model": model, "max_tokens": max_tokens, "system": system,
              "messages": [{"role": "user", "content": prompt}]},
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        raise AIError(f"AI service error {r.status_code}")
    data = r.json()
    return "".join(b.get("text", "") for b in data.get("content", []))


def extract_json(text):
    """Pull the first JSON object out of a model reply."""
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise AIError("The AI did not return JSON")
    return json.loads(text[start:end + 1])

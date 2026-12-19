"""TeachMate AI agents: five specialists plus the Coordinator.

Specialist agents. Each one owns a system prompt (prompts.json),
fills it from the teacher's inputs, calls the model and validates the JSON."""
import json
import os
from functools import lru_cache

import ai_client

ROOT = os.path.dirname(os.path.abspath(__file__))
TOOLS = ["lesson_plan", "quiz", "worksheet", "explain", "evaluate"]


@lru_cache(maxsize=1)
def load_prompts():
    with open(os.path.join(ROOT, "prompts.json"), encoding="utf-8") as f:
        return json.load(f)


@lru_cache(maxsize=1)
def load_demo():
    with open(os.path.join(ROOT, "demo.json"), encoding="utf-8") as f:
        return json.load(f)


class _Safe(dict):
    def __missing__(self, key):
        return ""


def clean(value, limit=8000):
    return str(value if value is not None else "").strip()[:limit]


class Agent:
    def __init__(self, tool):
        prompts = load_prompts()
        if tool not in prompts or tool in ("defaults", "common_rules"):
            raise ValueError(f"Unknown tool: {tool}")
        self.tool = tool
        self.spec = prompts[tool]
        self.name = self.spec["agent"]

    def build(self, fields):
        values = _Safe(load_prompts()["defaults"])
        for k, v in (fields or {}).items():
            v = clean(v)
            if v:
                values[k] = v
        prompt = self.spec["template"].format_map(values)
        prompt += ("\n\nReturn only one valid JSON object, no markdown, in exactly this shape:\n"
                   + self.spec["schema"])
        return self.spec["system"] + "\n\n" + load_prompts().get("common_rules", ""), prompt

    def validate(self, data):
        if not isinstance(data, dict) or self.spec["required"] not in data:
            raise ai_client.AIError("The AI reply was missing required fields")
        return data

    def run(self, fields):
        """Returns (result, mode). mode is 'ai' or 'demo'."""
        if not ai_client.is_configured():
            return load_demo()[self.tool], "demo"
        system, prompt = self.build(fields)
        try:
            return self.validate(ai_client.extract_json(ai_client.generate(system, prompt))), "ai"
        except (ai_client.AIError, ValueError) as exc:
            if str(exc).startswith("AI service error"):
                raise  # a setup or quota problem: asking again will not help
            retry = prompt + "\n\nYour last reply was not valid. Return valid JSON only."
            return self.validate(ai_client.extract_json(ai_client.generate(system, retry))), "ai"


# ---------- Coordinator Agent ----------
class Coordinator(Agent):
    def __init__(self):
        super().__init__("coordinator")

    def plan(self, request):
        data, mode = self.run({"request": request})
        tasks = [t for t in data.get("tasks", []) if t.get("tool") in TOOLS][:3]
        return tasks, data.get("follow_up_question"), mode

    def handle(self, request):
        tasks, question, mode = self.plan(request)
        trail = [self.name] + [Agent(t["tool"]).name for t in tasks]

        def work(task):
            agent = Agent(task["tool"])
            result, m = agent.run(task)
            return {"tool": task["tool"], "agent": agent.name, "fields": task, "result": result, "mode": m}

        # Specialists work at the same time, so a combined request takes about as long as one.
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(work, tasks))
        return {"follow_up_question": question if not results else None,
                "results": results, "agents": trail, "mode": mode}

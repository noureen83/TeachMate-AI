"""TeachMate AI: Flask backend.

Run locally:  flask --app app run --debug
Production:   gunicorn app:app
"""
import hashlib
import json
import os
import time
from collections import defaultdict, deque

try:  # some serverless hosts ship Python without sqlite; fall back to memory
    import sqlite3
except ImportError:  # pragma: no cover
    sqlite3 = None

from flask import Flask, g, jsonify, request, send_from_directory

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import ai_client
from agents import TOOLS, Agent, Coordinator

_default_db = "/tmp/teachmate.db" if os.getenv("VERCEL") else os.path.join(os.path.dirname(__file__), "teachmate.db")
DB_PATH = os.getenv("DATABASE_PATH", _default_db)
RATE_LIMIT = int(os.getenv("RATE_LIMIT_PER_MINUTE", "12"))
CACHE_SECONDS = 600

# Every file sits in the project root, so the app works even if folders were not uploaded.
ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = {"styles.css", "render.js", "app.js"}
app = Flask(__name__, static_folder=None)
app.config["JSON_AS_ASCII"] = False
app.json.ensure_ascii = False

_cache = {}
_hits = defaultdict(deque)


# ---------- database ----------
def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute(
            """CREATE TABLE IF NOT EXISTS materials (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 tool TEXT NOT NULL, title TEXT, class_level TEXT, subject TEXT,
                 topic TEXT, language TEXT, input_json TEXT, output_json TEXT NOT NULL,
                 created_at REAL NOT NULL)"""
        )
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    conn = g.pop("db", None)
    if conn:
        conn.close()


# ---------- helpers ----------
def rate_limited():
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "?").split(",")[0]
    now, q = time.time(), _hits[ip]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_LIMIT:
        return True
    q.append(now)
    return False


def cached(key, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    value = fn()
    _cache[key] = (time.time(), value)
    return value


def friendly(exc):
    """Turn a provider error into a short message a teacher can act on."""
    text = str(exc)
    low = text.lower()
    if "api key" in low or "api_key" in low or "401" in text or "permission" in low:
        return "The AI key was not accepted. Check AI_API_KEY in your hosting settings, then redeploy."
    if "quota" in low or "429" in text or "rate" in low:
        return "The free AI limit was reached for now. Please wait a minute and try again."
    if "model" in low:
        return "The AI model name was refused. Set AI_MODEL to a current model (see /health?test=1)."
    return "The AI could not answer right now (" + text[:160] + "). Please try again."


def error(msg, code=400):
    return jsonify({"error": msg}), code


# ---------- pages ----------
@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/assets/<name>")
def asset(name):
    if name not in ASSETS:
        return error("Not found", 404)
    return send_from_directory(ROOT, name)


@app.get("/data/<name>.json")
def data_file(name):
    if name not in ("prompts", "demo"):
        return error("Not found", 404)
    return send_from_directory(ROOT, f"{name}.json")


@app.get("/health")
def health():
    info = {"status": "ok", "ai": "live" if ai_client.is_configured() else "demo",
            "provider": ai_client.provider(), "model": ai_client.active_model()}
    if request.args.get("test") and ai_client.is_configured():
        if rate_limited():
            info["ai_test"] = "rate limited, wait a minute"
            return info
        try:
            t0 = time.time()
            reply = ai_client.generate("Reply with the single word OK.", "Say OK", max_tokens=20)
            info["ai_test"] = "ok: " + reply.strip()[:40]
            info["seconds"] = round(time.time() - t0, 1)
            info["model"] = ai_client.active_model()
        except Exception as exc:  # show the provider's reason so setup problems are easy to fix
            info["ai_test"] = "error: " + str(exc)[:400]
    return info


# ---------- AI API ----------
@app.post("/api/generate/<tool>")
def generate(tool):
    if tool not in TOOLS:
        return error("Unknown tool", 404)
    if rate_limited():
        return error("Too many requests. Please wait a minute and try again.", 429)
    fields = (request.get_json(silent=True) or {}).get("fields", {})
    if tool == "evaluate":
        if not str(fields.get("student_answer", "")).strip():
            return error("Please paste the student's answer.")
    elif not str(fields.get("topic", "")).strip():
        return error("Please enter a topic.")
    agent = Agent(tool)
    key = hashlib.sha256(json.dumps([tool, fields], sort_keys=True).encode()).hexdigest()
    try:
        result, mode = cached(key, lambda: agent.run(fields))
    except Exception as exc:  # never leak stack traces to teachers
        app.logger.error("generation failed: %s", exc)
        return error(friendly(exc), 502)
    return jsonify({"tool": tool, "result": result, "mode": mode,
                    "agents": ["Coordinator Agent", agent.name]})


@app.post("/api/ask")
def ask():
    if rate_limited():
        return error("Too many requests. Please wait a minute and try again.", 429)
    text = str((request.get_json(silent=True) or {}).get("request", "")).strip()[:1500]
    if not text:
        return error("Type what you would like to prepare.")
    try:
        return jsonify(Coordinator().handle(text))
    except Exception as exc:
        app.logger.error("coordinator failed: %s", exc)
        return error(friendly(exc), 502)


# ---------- library ----------
_memory = []  # used only when sqlite is unavailable or the disk is read-only


def _use_memory():
    if sqlite3 is None:
        return True
    try:
        db()
        return False
    except Exception:
        app.logger.warning("SQLite unavailable, using in-memory library")
        return True


@app.get("/api/library")
def library_list():
    if _use_memory():
        return jsonify(sorted(_memory, key=lambda r: -r["created_at"])[:200])
    rows = db().execute("SELECT * FROM materials ORDER BY created_at DESC LIMIT 200").fetchall()
    return jsonify([
        {"id": r["id"], "tool": r["tool"], "title": r["title"], "class_level": r["class_level"],
         "subject": r["subject"], "topic": r["topic"], "language": r["language"],
         "fields": json.loads(r["input_json"] or "{}"), "result": json.loads(r["output_json"]),
         "created_at": r["created_at"]} for r in rows])


@app.post("/api/library")
def library_save():
    body = request.get_json(silent=True) or {}
    tool, result, fields = body.get("tool"), body.get("result"), body.get("fields") or {}
    if tool not in TOOLS or not isinstance(result, dict):
        return error("Nothing to save")
    title = str(body.get("title") or result.get("title") or fields.get("topic") or tool)[:200]
    if _use_memory():
        item_id = (max((r["id"] for r in _memory), default=0) + 1)
        _memory.append({"id": item_id, "tool": tool, "title": title, "class_level": fields.get("class_level"),
                        "subject": fields.get("subject"), "topic": fields.get("topic"), "language": fields.get("language"),
                        "fields": fields, "result": result, "created_at": time.time()})
        return jsonify({"id": item_id}), 201
    cur = db().execute(
        "INSERT INTO materials (tool,title,class_level,subject,topic,language,input_json,output_json,created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (tool, title, fields.get("class_level"), fields.get("subject"), fields.get("topic"),
         fields.get("language"), json.dumps(fields, ensure_ascii=False),
         json.dumps(result, ensure_ascii=False), time.time()))
    db().commit()
    return jsonify({"id": cur.lastrowid}), 201


@app.delete("/api/library/<int:item_id>")
def library_delete(item_id):
    if _use_memory():
        _memory[:] = [r for r in _memory if r["id"] != item_id]
        return jsonify({"deleted": item_id})
    db().execute("DELETE FROM materials WHERE id=?", (item_id,))
    db().commit()
    return jsonify({"deleted": item_id})


if __name__ == "__main__":
    app.run(debug=True)

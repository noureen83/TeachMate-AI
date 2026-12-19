# TeachMate AI

**Your Intelligent AI-Powered Teaching Assistant.** Making teaching smarter, easier and better.

TeachMate AI helps teachers (and students) create lesson plans, quizzes, worksheets, simple topic explanations and answer feedback in seconds, for any class, subject and topic, in English, Urdu or both. A Coordinator Agent understands free-text requests and hands each part to one of five specialist AI agents. The teacher always reviews, edits and decides what to use: AI is a teaching partner, not a replacement for teachers.

## Features

| Tool | What you get | Status |
|---|---|---|
| Lesson Plan Generator | Hook, Bloom's objectives, materials, explanation, timed activities, questions, revision, homework, support/challenge, assessment | Working |
| Quiz Generator | MCQ, true/false, short answer, answer key with explanations; interactive student practice with score | Working |
| Worksheet Creator | Fill in the blanks, true/false, short questions, matching, word problems, printable header and answer key | Working |
| Teaching Assistant | Simple explanation, steps, analogy, local examples, key points, common mix-ups, self-check, follow-up questions | Working |
| Answer Evaluation | Marks, verdict, strengths, mistakes, how to improve, model answer, kind feedback to the student | Working |
| Ask TeachMate (Coordinator) | Type any request, e.g. "lesson plan and 5 MCQs on photosynthesis for class 7"; it runs several agents in order | Working |
| Teacher notes | Paste textbook text or syllabus points (or load a .txt file) and the agents follow it | Working |
| Library | Save, search, filter, reopen and delete materials (SQLite) | Working |
| Export | Copy, download Word (.doc), print / save as PDF, read aloud | Working |
| Student mode | Simplified view: Explain it to me, Practice quiz, Check my answer | Working |
| Real AI | Any Claude or OpenAI-compatible model via `.env`; Demo mode with sample outputs when no key is set | Connected |
| Planned | Teacher accounts, voice input in Urdu/English, progress insights, batch marking, agent self-review | Planned |

## Quick start

```bash
git clone <your-repo-url> teachmate-ai && cd teachmate-ai
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env        # add your AI_API_KEY (optional: without it the app runs in Demo mode)
flask --app app run --debug # open http://127.0.0.1:5000
```

Run the tests: `pytest -q`

### Configure the AI

| Variable | Example | Notes |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | or `openai` (any OpenAI-compatible API, set `AI_BASE_URL`) |
| `AI_API_KEY` | `sk-...` | never commit this; leave empty for Demo mode |
| `AI_MODEL` | `claude-sonnet-5-5` | `claude-haiku-5-5` is cheaper and faster |
| `RATE_LIMIT_PER_MINUTE` | `12` | per IP |

**Free option (Google Gemini):** `AI_PROVIDER=openai`, `AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `AI_API_KEY=<key from aistudio.google.com>`, `AI_MODEL=<a Gemini "flash" model name shown in AI Studio>`.

## Deploy (free tier, about 5 minutes)

**Vercel (free, no card):** on vercel.com choose Add New, Project, import this GitHub repo, add the environment variables below, and click Deploy. Vercel detects the Flask `app` in `app.py` and serves `public/` from its CDN. Saved library items live in `/tmp` there and reset when the function restarts.


**Render:** push this repo to GitHub, then on render.com choose New, Blueprint, pick the repo (it reads `render.yaml`), and add `AI_API_KEY` under Environment. Render gives you a public `https://...onrender.com` URL.

**PythonAnywhere / Railway / any host with Python:** start command `gunicorn app:app --bind 0.0.0.0:$PORT --timeout 120`.

Note: on free hosts the SQLite file resets when the service restarts. For permanent storage point `DATABASE_PATH` at a persistent disk.

## Architecture

```mermaid
flowchart LR
  U[Teacher / Student<br>browser UI: HTML, CSS, JS] -->|form or free text| F[Flask API<br>/api/generate, /api/ask, /api/library]
  F --> C[Coordinator Agent]
  C --> L[Lesson Planner]
  C --> Q[Quiz Generator]
  C --> W[Worksheet Agent]
  C --> T[Teaching Assistant]
  C --> E[Evaluation Agent]
  L & Q & W & T & E --> AI[(LLM API<br>Claude / OpenAI-compatible)]
  F --> DB[(SQLite<br>saved materials)]
  F -->|validated JSON| U
```

Each agent has its own system prompt in `data/prompts.json`, fills it from the teacher's inputs, asks the model for strict JSON, validates it, and retries once if the reply is not valid. The browser renders the JSON as formatted cards (every AI value is inserted as text, never HTML). Identical requests are cached for 10 minutes to save API cost. See `docs/architecture.md` for details.

## Project structure

```
app.py               Flask routes, rate limit, cache, SQLite library
ai_client.py         Swappable LLM client (Anthropic / OpenAI-compatible) + JSON extraction
agents.py            five specialist agents + the Coordinator Agent
data/                prompts.json (all agent prompts), demo.json (sample outputs for Demo mode)
public/static/      UI, renderers, app logic
templates/index.html Single-page interface
tests/               pytest suite (runs offline in Demo mode)
docs/                architecture and prompt notes
```

## Tech stack

Python, Flask, HTML/CSS/JavaScript, LLM API (Claude by default), SQLite, GitHub, gunicorn. Fonts: Outfit, Inter, Noto Nastaliq Urdu.

## Responsible AI

Output is generated for teacher review. Agents are instructed to stay age-appropriate and educational, and the UI labels sample output clearly. Teachers should check facts before using material in class.

# Usra (أسرة)

**Personal and family AI health concierge.** Usra files a family's health paperwork, keeps one timeline of everyone's care, and, after the family approves, contacts clinics, pharmacies, opticians and insurers on their behalf. It handles non-clinical coordination only: no diagnosis, triage, dosing or interpretation of results.

## What is here

| Path | What it is |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Technical architecture: system overview, deployment, domain model, agents, approval envelopes, privacy, platform, evals and the phased build plan |
| `Usra_Prototype (1).html` | Clickable web prototype with a fictional family, providers and insurer. Open it in a browser; nothing is sent anywhere |
| [`mobile/`](mobile/README.md) | The app (Expo, React Native). Runs in Expo Go |
| [`server/`](server/) | The MVP server (Node, Hono): sign-in, records, Inbox reading, Usra chat with document search (RAG), approvals and the booking agent (LangGraph), prevention reminders, an MCP server |
| [`docs/MVP_PLAN.md`](docs/MVP_PLAN.md) · [`docs/DEMO.md`](docs/DEMO.md) | The MVP build plan, and the run-through for showing it |
| [`db/`](db/SCHEMA.md) | Database schema, migrations and tests (PostgreSQL) |
| [`EVALS.md`](EVALS.md) | Golden datasets, metrics and experiments (chat, document reading, retrieval) |
| [`skills/usra-family-health/`](skills/usra-family-health/SKILL.md) | A Skill: how an AI assistant should use Usra's MCP tools, safely |
| `design/stitch/` | Screens exported from Google Stitch, for reference |

## Run the MVP on a Mac

Needs Node 24 and PostgreSQL 16 (`brew install postgresql@16`). Everything about the demo family is fictional.

```bash
scripts/db.sh setup                         # database in .localdb/, all migrations, the demo family
cp server/.env.example server/.env          # then add your Anthropic API key
cd server && npm install && npm run dev     # http://localhost:8787; sign-in codes print here
cd mobile && npm install && npx expo start  # scan the QR code with Expo Go
```

**Fake mode:** `USRA_FAKE_CLAUDE=1` in `server/.env` makes the chat and document reading answer with canned text and never call Claude, so building and clicking through costs nothing. Remove it, or set it to `0`, and restart the server for a real demo. Tests and evals always use real behaviour.

**Document search (RAG)** needs pgvector 1.0 for PostgreSQL 16 (built from source; `scripts/db.sh` skips it if missing). The embedding model (about 140 MB) downloads to `server/.models/` on first use. `npm run rag:backfill` indexes documents read before search existed.

**MCP server:** `cd server && npm run mcp:token -- sara@usra-demo.test`, put the token in `USRA_TOKEN`, then `npm run mcp` (or let Claude Code start it from `.mcp.json`). Evals: `npm run evals -- chat|docs` (calls Claude, with a budget cap) and `npm run evals:rag` (free).

Sign in as `sara@usra-demo.test` (or `mama@usra-demo.test`). To start the demo over, use **Family → Start the demo again**, or `scripts/db.sh reset`. Tests: `cd server && npm test` (needs the server running).

## Status

Pre-pilot. The architecture builds on the Ihtama MVP ([danazzie/ElderlyCareApp](https://github.com/danazzie/ElderlyCareApp), branch `master`), which served families caring for an elderly parent. Usra widens the audience to self-managers, parents and adult caregivers, and adds approved actions with outside parties in phases.

Phase 1 is a mobile app (Expo, iOS and Android) hosted in Qatar.

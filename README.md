# Usra (أسرة)

**Personal and family AI health concierge.** Usra files a family's health paperwork, keeps one timeline of everyone's care, and, after the family approves, contacts clinics, pharmacies, opticians and insurers on their behalf. It handles non-clinical coordination only: no diagnosis, triage, dosing or interpretation of results.

**Try it: [usra-pi.vercel.app](https://usra-pi.vercel.app).** Sign in as `sara@usra-demo.test`; the code shows on the screen. The family, clinics and insurer are fictional, and the demo starts over every night, so please don't enter real health details. Everyone who signs in shares the same chat. Reading documents is canned on the live demo, and the chat is too until real answers are switched on (see Deploy); to see everything for real, run it on a Mac with your own API key (below). There is also a [clickable prototype](https://usra-pi.vercel.app/prototype).

## What is here

| Path | What it is |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Technical architecture: system overview, deployment, domain model, agents, approval envelopes, privacy, platform, evals and the phased build plan |
| [`prototype/`](prototype/index.html) | Clickable web prototype with a fictional family, providers and insurer, matching what the MVP does (Ask Usra with sources, document reading, booking with approval, vaccines and check-ups). Open it in a browser; nothing is sent anywhere |
| [`mobile/`](mobile/README.md) | The app (Expo, React Native). Runs in Expo Go |
| [`server/`](server/) | The MVP server (Node, Hono): sign-in, records, Inbox reading, Usra chat with document search (RAG), approvals and the booking agent (LangGraph), prevention reminders, an MCP server |
| [`docs/MVP_PLAN.md`](docs/MVP_PLAN.md) · [`docs/DEMO.md`](docs/DEMO.md) | The MVP build plan, and the run-through for showing it |
| [`db/`](db/SCHEMA.md) | Database schema, migrations and tests (PostgreSQL) |
| [`EVALS.md`](EVALS.md) | Golden datasets, metrics and experiments (chat, document reading, retrieval) |
| [`COSTS.md`](COSTS.md) | Claude tokens and cost per task, and how to measure them again |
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

## Deploy (Vercel)

Every push to `main` deploys to production, and every pull request gets its own preview link. Vercel runs [`scripts/vercel-build.sh`](scripts/vercel-build.sh) (from [`vercel.json`](vercel.json)), which:

- applies new migrations to the database and seeds the demo family once (a nightly job then keeps its dates current);
- builds the app's web version, served at `/`;
- copies the prototype, served at `/prototype`;
- bundles the server into one function, served at `/api`.

To set it up once:

1. Sign in at vercel.com with GitHub and import `danazzie/Usra`. Keep the defaults: `vercel.json` sets the build.
2. In the project, **Storage → Create → Neon** (Postgres), connected to Production and Preview. It adds `DATABASE_URL` and `DATABASE_URL_UNPOOLED`. pgvector is available on Neon, and the migrations enable it.
3. In **Settings → Environment Variables**, add:
   - `USRA_EMBEDDINGS=off`. The 140 MB model doesn't fit in a function, so search uses keywords.
   - `USRA_FAKE_CLAUDE=1`. Nothing is spent. Instead, add `ANTHROPIC_API_KEY` for real reading and chat.
   - For real chat answers within limits, keep `USRA_FAKE_CLAUDE=1` and add, for Production only, `USRA_LIVE_CHAT=1` and an `ANTHROPIC_API_KEY` made for the demo, with its own spending limit in the Anthropic Console. Reading documents stays off: the four samples show a reading written by hand, and a visitor's own file is kept but not read. See [`server/src/live-chat.ts`](server/src/live-chat.ts) for the settings: 40 questions a day for everyone together (`USRA_CHAT_DAILY`), $4 in all (`USRA_CHAT_TOTAL_USD`), Sonnet 5.5 (`USRA_CHAT_MODEL`). When a limit is reached the chat says so; emergencies are still answered.
   - Optionally `OPENAI_API_KEY`, for voice notes: OpenAI turns the recording into text and Usra doesn't keep it. Without it the browser's own speech to text is used (Chrome, Edge, Safari; English; free), and people can type or try a sample. With `USRA_LIVE_CHAT=1`, sorting a visitor's own note counts towards the same limits as the chat; the sample notes cost nothing. Set a spending limit on the key.
   - Optionally `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` and `LANGSMITH_PROJECT`.
   - `CRON_SECRET`, Production only: a long random value (`openssl rand -hex 32`). It switches on the nightly refresh of the demo family, below.
4. Redeploy.

On Vercel:

- The server connects as the Neon owner and switches to `usra_app` or `usra_worker` in every transaction (`SET LOCAL ROLE`), so row-level security works as it does on the Mac.
- Uploaded files are stored in the database (`usra_files.stored_files`), because functions keep no files.
- An upload's reply waits for the reading to finish.
- Sign-in codes appear in the project's Vercel logs (**Logs**), as they do in the server window on the Mac. With `USRA_DEMO_CODES=1` (set on the live demo), the two fictional demo accounts, `sara@usra-demo.test` and `mama@usra-demo.test`, get their code on screen instead; every other address still only gets it by email or in the logs. Those two have no limit on codes and any number of visitors can sign in at once; every other address keeps its limit of 5 codes an hour.
- **The demo family starts over every night**, just after midnight in Qatar, so its appointments, deliveries, free clinic times and run-out dates never drift into the past. Vercel Cron calls `/api/cron/demo-refresh`, which empties the one fictional household and seeds it again with today's dates, in a single transaction ([`server/src/demo-refresh.ts`](server/src/demo-refresh.ts)).
  - Whatever visitors added or changed in the demo family is gone the next day, uploads included. They stay signed in, and the activity log is kept.
  - No other household's rows are changed. New clinic times are added to the shared fictional directory, and times booked as the demo family become free again.
  - The address needs `CRON_SECRET`, which only Vercel sends, and does its work at most once a day. Being signed in to the demo is not enough, and without the setting the address is off.
  - To refresh at once, for example before showing it: run the job from **Settings → Cron Jobs**, or `DATABASE_URL='…' npm --prefix server run demo:refresh` with Neon's connection string, which has no once-a-day limit.
  - The letters are saved phone photos, in [`db/seed/photos/`](db/seed/photos/), and each says it is a demo. Their dates are fixed: the next visits are between 15 and 31 March 2027. For later dates, change the text in [`server/src/demo-documents.ts`](server/src/demo-documents.ts) or [`server/src/samples.ts`](server/src/samples.ts), run `npm --prefix server run demo:photos`, and look at the new pictures before committing.
  - To change what the family looks like, edit `db/seed/`, or [`server/src/demo-documents.ts`](server/src/demo-documents.ts) for its letters and reports: the next refresh after the deploy picks it up. A new table that belongs to a household also needs a line in [`db/seed/demo_clear.sql`](db/seed/demo_clear.sql).
- Each pull request's preview gets its own copy of the database (a Neon branch), so trying one out doesn't touch the live demo.
  - Neon's Free plan allows 10 branches, the main one included, and keeps a preview's until its deployment is deleted in Vercel. Merging is not enough. When they run out, the build stops at once with "integration resources failed to provision": delete the previews of merged pull requests in Vercel, then redeploy.

## Status

Pre-pilot. Usra is for self-managers, parents and adult caregivers. Approved actions with outside parties are added in phases.

Phase 1 is a mobile app (Expo, iOS and Android) hosted in Qatar.

## Licence

© 2026–2027 The Usra team. All rights reserved. The code is public so it can be read and assessed; please ask before reusing it. Third-party packages keep their own licences.

# Usra (أسرة) — Technical Architecture

**Personal and family AI health concierge.** Usra files a family's health paperwork, keeps one timeline of everyone's care, and — after the family approves — contacts clinics, pharmacies, opticians and insurers on their behalf. It never diagnoses, triages, doses or interprets clinical results.

Status: proposed architecture, December 2026. Builds on the Ihtama MVP (`danazzie/ElderlyCareApp`, branch `master`).

---

## 1. What carries over from the MVP, and what changes

Ihtama was built for one situation: several relatives caring for one elderly parent. Usra serves anyone managing health admin — for themselves, their children, their parents, or all of them at once — and it moves from *explaining records* to *acting on them*.

| Area | Ihtama MVP (keep the pattern) | Usra (what changes) |
|---|---|---|
| Tenancy | `CareCircle` = one care recipient; `Membership(role)` | `Household` holds many `Person` profiles; access is per person through `AccessGrant` scopes, not one role per circle |
| Who the user is | A caregiver, never the patient | Often the patient: the first persona is the proactive self-manager. A user is usually also a `Person` |
| Input | PDF/photo upload, voice note | One **Inbox**: screenshots, photos, PDFs, WhatsApp forwards, share-sheet, voice. Usra must also decide *whose* it is |
| Document graph (A) | Discharge letter → medications, appointments | Many more document kinds (pharmacy orders, insurance letters, vaccination cards, lens prescriptions, school forms, visit summaries) → Passport facts, timeline events and proposed tasks |
| Voice graph (B) | Caregiver daily update with red flags | Kept for spoken requests and notes; red-flag rule kept |
| Ask graph (C) | Q&A with citations and a clinical redirect | Becomes the **Concierge**: understands a request, plans, delegates to specialists, verifies |
| Human in the loop | `interrupt()` before anything is written to the plan | Same, plus a second gate: nothing goes to an **outside party** without an approval bound to the exact data, recipient and price |
| Outside world | None (read-only) | WhatsApp, phone, online booking, refills, insurance pre-approval — added in phases |
| MCP server | `get_care_record`, `search_care_documents`, `propose_care_plan_change` | Becomes the internal **capability layer** used by every agent, with three tool tiers: read, propose, act |
| Models | `ModelRouter` with tiers, fallback and offline fixtures | Kept unchanged as the only door to model providers; adds PII minimisation before every call |
| Evals | 39 golden cases, safety gate at 100% in CI | Extended to routing, provider messages, approval envelopes, Arabic; the pilot metrics become production metrics |
| Storage | SQLite + Chroma + local files | Postgres + pgvector + encrypted object storage, hosted in-country |
| Client | React PWA | Expo app for iOS and Android, WhatsApp as a channel; the MVP's web app is retired |

Ideas from the MVP that become hard rules in Usra:

1. **Tenancy is a `WHERE` clause, never a prompt.** Every row and every vector chunk carries `household_id` and `person_id`.
2. **Provenance on every fact.** Each Passport entry links to the source document, page and verbatim quote (from the `care-document-review` Skill).
3. **One write path, behind a human decision.** Agents propose; only code reached after an approval writes or sends.
4. **Copy values as written.** Doses and schedules are never normalised or inferred.
5. **Offline demo mode.** CI and demos run on deterministic fixtures at zero cost.

## 2. Design principles

| Principle | What it means in the code |
|---|---|
| Non-clinical by construction | A route classifier sends clinical questions to a redirect that quotes the record and points to a clinician. There are no tools that could diagnose, triage or change a dose. |
| Software, not AI, for permissions, calculations and audit | Access grants, quotas, refill run-out dates, due dates, prices and the audit log are deterministic code. The model may *suggest* a date; the scheduler *computes* it. |
| Approve the exact thing | An approval covers one action, one recipient, a listed set of data fields and a price cap. If any of these changes, Usra asks again. |
| Earn each integration | Every outside connection sits behind a channel adapter, so moving from a manual WhatsApp message to a partner API does not touch the agents. |
| Show its working | Every task shows whose data it uses, where it came from, what is confirmed, and whether the family approved the next step. |
| Small team, one codebase | A modular monolith with an API process and a worker process. No microservices until a module has its own scaling or compliance reason. |

## 3. System overview

```mermaid
flowchart TB
  subgraph Clients
    APP["Usra app<br/>Expo · iOS / Android<br/>share-sheet, camera, voice"]
    WAF["WhatsApp<br/>family number"]
    OPS["Ops console<br/>internal"]
  end

  APP --> GW["API · FastAPI<br/>auth, policy, REST, uploads"]
  WAF --> CH
  OPS --> GW

  subgraph Core["Usra core · modular monolith"]
    GW --> MOD["Domain modules<br/>household · passport · inbox · timeline<br/>tasks & approvals · supplies · directory<br/>coverage · billing · audit · notifications"]
    POL["Policy engine<br/>grants, scopes, quotas,<br/>approval envelopes"]
    GW --> POL
    MOD --> POL
  end

  subgraph Agents["Agent runtime · worker process"]
    CON["Concierge<br/>understand · plan · delegate · verify"]
    CP["Care Planner"]
    AN["Access Navigator"]
    FC["Follow-through<br/>Coordinator"]
    CON --> CP & AN & FC
    CAP["Capability layer · MCP<br/>read / propose / act tools"]
    CP & AN & FC & CON --> CAP
    MR["ModelRouter<br/>tiers · fallback · fixtures<br/>PII minimiser"]
    CP & AN & FC & CON --> MR
  end

  CAP --> POL
  CAP --> MOD
  CAP --> EX["Action executor<br/>checks approval token"]
  EX --> CH["Channel adapters"]

  subgraph Outside["Outside parties"]
    WAP["WhatsApp<br/>provider number"]
    TEL["Phone<br/>voice agent"]
    BOOK["Online booking"]
    PART["Partner APIs<br/>pharmacy · optical · insurer"]
  end
  CH --> WAP & TEL & BOOK & PART

  subgraph Data["Data · in-country cell"]
    PG[("Postgres<br/>+ pgvector<br/>row-level security")]
    OBJ[("Object storage<br/>per-household keys")]
    Q[("Queue + timers")]
    AUD[("Append-only<br/>audit log")]
  end
  MOD --> PG & OBJ & AUD
  Agents --> Q
  Q --> Agents
```

**Processes.** One container image, two roles: `api` (serves HTTP, never calls a model inline except for chat streaming) and `worker` (runs agent graphs, timers, channel webhooks, outbound sends). They share the database and the domain modules.

**Why a modular monolith.** Two founders, a pilot of 100 households, and strong coupling between "what is approved" and "what agents may do". Module boundaries are enforced with import rules and separate schemas, so a module can be split out later (channels and the voice agent are the likeliest first candidates).

### Technical architecture

Each country runs one cell in an in-country cloud region, and every service that stores or reads health data lives inside it.

```mermaid
flowchart TB
  APP["Usra app<br/>Expo · iOS and Android"]
  OPST["Ops team<br/>internal console, SSO"]

  subgraph CELL["Qatar cell · in-country cloud region"]
    LB["Load balancer<br/>TLS · WAF · rate limits"]
    API["api service<br/>FastAPI containers<br/>REST, uploads, chat stream"]
    WK["worker service<br/>LangGraph graphs, timers<br/>webhooks, outbound sends"]
    OBJ[("Object storage<br/>encrypted files<br/>card images, PDFs")]
    PG[("Postgres 16<br/>pgvector, RLS<br/>queue, checkpoints")]
    KMS["KMS<br/>per-household keys<br/>token signing"]
    TR["Tracing<br/>OpenTelemetry, no document text"]
    AUD[("Audit log<br/>append-only, hash-chained")]
  end

  subgraph OUT["Outside the cell"]
    MP["Model providers<br/>PII-minimised calls"]
    WAB["WhatsApp Business<br/>reminders, webhooks"]
    PUSH["Push<br/>APNs and FCM"]
    TP["Telephony, partners<br/>Phase 3 onward"]
  end

  CI["Build and release<br/>GitHub Actions, container registry, deploy<br/>offline evals and the safety gate must pass first"]

  APP --> LB
  OPST --> LB
  LB --> API
  LB --> WK
  API --> OBJ
  API --> PG
  WK --> PG
  WK --> KMS
  WK --> OUT
  CI --> CELL

  classDef later stroke-dasharray: 5 4
  class TP later
```

The app and the ops team reach the cell only through the load balancer. The api service answers requests; the worker runs agent graphs and timers and is the only service that calls anything outside the cell. Postgres holds records, vectors, the job queue and LangGraph checkpoints; KMS holds per-household data keys and the key that signs approval tokens. Dashed: telephony and partner APIs arrive in Phase 3. A UAE cell repeats the same layout.

## 4. Domain model

```mermaid
erDiagram
  USER ||--o{ HOUSEHOLD_MEMBER : joins
  HOUSEHOLD ||--o{ HOUSEHOLD_MEMBER : has
  HOUSEHOLD ||--o{ PERSON : contains
  USER |o--o| PERSON : "is (self profile)"
  PERSON ||--o{ ACCESS_GRANT : "grants access"
  USER ||--o{ ACCESS_GRANT : receives
  PERSON ||--o{ PASSPORT_FACT : has
  PERSON ||--o{ COVERAGE : "insured by"
  INBOX_ITEM }o--o{ PERSON : "filed to"
  INBOX_ITEM ||--o{ EXTRACTED_ITEM : yields
  EXTRACTED_ITEM ||--o| PASSPORT_FACT : "becomes, once approved"
  PERSON ||--o{ TIMELINE_EVENT : has
  PERSON ||--o{ SUPPLY : uses
  TASK ||--o{ ACTION : "carried out by"
  ACTION ||--o| APPROVAL : needs
  ACTION }o--|| COUNTERPARTY : "with"
  ACTION ||--o{ CONVERSATION_TURN : logs
  HOUSEHOLD ||--|| SUBSCRIPTION : "pays for"
```

| Entity | Purpose | Notes |
|---|---|---|
| `User` | A login: phone number, passkey, locale (ar/en) | Replaces email + password from the MVP |
| `Household` | Billing and sharing unit | Free/Individual/Family/Employer plan, task quota |
| `Person` | One profile: self, child, parent, partner | `managed_by` for minors; adults manage themselves and grant access |
| `AccessGrant` | Who may do what for whom | Scopes: `view_passport`, `view_documents`, `manage_timeline`, `request_actions`, `approve_actions`, `act_by_phone`, `share_insurance_card`. Granted by the adult themself ("Mama said Usra can call for her"), revocable at any time |
| `InboxItem` | Anything dropped in | Status: `received → reading → needs_owner → needs_review → filed / rejected` |
| `ExtractedItem` | Draft fact with page, quote, confidence and flags | Same as the MVP, plus `person_id` and new kinds (`order`, `coverage`, `prescription_optical`, `immunisation_record`, `referral`, `renewal`) |
| `PassportFact` | Approved record: medicine, document, insurance card, key detail | Always links to its source item |
| `Coverage` | Insurer, plan, member number, card images, known rules | Rules are curated data in Phase 2, not model guesses |
| `TimelineEvent` | Visits, deliveries, follow-ups, renewals | Recurrence rules are computed by the scheduler |
| `Supply` | Medicine, lenses, hearing-aid service | `quantity`, `use_per_day`, `last_filled`; the run-out date is calculated |
| `Task` | A goal the family cares about ("Order Sara's lenses") | Counts against the plan quota once Usra acts |
| `Action` | One step towards a task that touches the outside world | State machine in §5.4 |
| `Approval` | The exact envelope a family member approved | Signed and hashed; see §5.3 |
| `Counterparty` | Clinic, pharmacy, optician, insurer, lab | Contact channels, opening hours, network status, partner flag |
| `ConversationTurn` | Every message or call segment with a counterparty | Raw content kept as untrusted input |
| `AuditEvent` | Who did what, to whose data, on which approval | Append-only and hash-chained |

**Migrating the MVP schema.** `CareCircle` splits into `Household` + `Person`; `Membership.role` becomes `HouseholdMember` + `AccessGrant` scopes; `Medication`/`Appointment` become kinds of `PassportFact`/`TimelineEvent`; `Task` gains a link to `Action`; `CaregiverProfile`/`CareRequest` are dropped (the marketplace is no longer the plan).

## 5. Agent architecture

### 5.1 Concierge and specialists

The deck's "one concierge, specialist workflows" maps onto LangGraph as **one orchestrating graph that calls three sub-graphs**. They are explicit, checkpointed workflows with defined tools — not free-roaming agents chatting to each other. The MVP's argument for LangGraph (pause at a human gate, survive restarts, resume from another device, bounded loops) applies even more strongly when a task waits days for an insurer.

| Agent | Job | Grows out of | Tools it may use |
|---|---|---|---|
| **Concierge** | Understands a request or new Inbox item, decides which specialist(s) to call, checks the result, talks to the family | Ask graph (C) | read tools; `delegate`; `ask_family` |
| **Care Planner** | Turns documents and requests into dated, source-linked actions; files Inbox items to the right person; keeps the Passport and timeline current | Document graph (A), voice graph (B) | read; `propose_passport_fact`; `propose_timeline_event`; `propose_task` |
| **Access Navigator** | Finds suitable providers (network, distance, slots, calendar), checks coverage rules, prepares booking and pre-approval requests | New | read; `search_directory`; `check_coverage_rules`; `draft_action` |
| **Follow-through Coordinator** | Executes approved actions, watches replies, chases, records outcomes, tracks supplies and renewals until done | New | read; `execute_action` (needs an approval token); `schedule_followup`; `file_outcome` |

```mermaid
flowchart LR
  IN["Request or<br/>Inbox item"] --> G1["Input guard<br/>injection · scope"]
  G1 --> R{"Route"}
  R -->|clinical| CR["Redirect quoting<br/>the record"]
  R -->|record question| QA["Answer with<br/>citations"]
  R -->|document| CP["Care Planner"]
  R -->|do something| PL["Plan task"]
  PL --> AN["Access Navigator<br/>options + draft action"]
  AN --> AP{{"Family approval<br/>interrupt()"}}
  CP --> RV{{"Family review<br/>interrupt()"}}
  RV --> CM["Commit to Passport<br/>+ timeline"]
  AP -->|approved| FC["Follow-through<br/>executes + waits"]
  AP -->|changed| AN
  FC -->|reply outside envelope| AP
  FC -->|stuck| HO["Human ops queue"]
  FC --> DONE["Outcome filed<br/>+ next reminder"]
```

### 5.2 Three tiers of tools

The capability layer is the MVP's MCP server, expanded. Agents, the eval runner and (later) the family's own AI clients use the same tools and the same authorisation path.

| Tier | Examples | Rule |
|---|---|---|
| **Read** | `get_passport`, `search_documents`, `get_timeline`, `get_coverage`, `search_directory` | Filtered by `household_id` and the caller's grants. Returns approved data only. |
| **Propose** | `propose_passport_fact`, `propose_task`, `draft_action` | Creates drafts only. A draft is visible in the app and changes nothing until a person approves it. |
| **Act** | `execute_action` | Refuses unless it receives a valid approval token whose hash matches the action payload. Only the Follow-through Coordinator holds this tool. |

The model never decides whether it is allowed to do something; the policy engine answers that before the tool runs.

### 5.3 Approval envelopes

An approval is not a yes/no on a chat message. It is a signed record of exactly what may happen:

```json
{
  "action": "request_preapproval_and_order",
  "person_id": "sara",
  "counterparty_id": "corniche-optics",
  "channel": "whatsapp",
  "discloses": ["name", "insurance_card_front", "insurance_card_back", "lens_prescription_2026_03"],
  "purpose": "Order contact lenses with insurance pre-approval",
  "limits": { "max_price_qar": 450, "valid_until": "2026-12-31" },
  "approved_by": "user_sara",
  "step_up": "biometric",
  "payload_sha256": "…"
}
```

- The app shows exactly the fields in `discloses` ("Front and back of your insurance card · Nothing else from your record") and the family member presses and holds to approve, with biometric step-up for documents and anything with a price.
- The executor recomputes the hash before sending. If an agent changed one field after approval, the send is refused.
- If the counterparty replies with something outside the envelope — a higher price, a different time, a request for more data — the Coordinator cannot accept it. It drafts a new approval.
- **Standing approvals** cover repeat jobs: "Reorder Mama's blood-pressure tablets from Wellcare each month, up to QAR 80." They are approvals with a schedule, shown in settings and revocable at any time.
- Who can approve: the person themself, or someone they granted `approve_actions`. For a child, the managing parent.

### 5.4 Action lifecycle

```mermaid
stateDiagram-v2
  [*] --> drafted
  drafted --> awaiting_approval
  awaiting_approval --> approved
  awaiting_approval --> cancelled
  approved --> sending
  sending --> waiting_reply
  waiting_reply --> waiting_reply: chase on timer
  waiting_reply --> needs_family: reply outside envelope
  needs_family --> awaiting_approval
  waiting_reply --> confirmed
  waiting_reply --> escalated: no reply / confused
  escalated --> waiting_reply: ops resolves
  confirmed --> verified: outcome filed
  verified --> [*]
```

Long waits ("Usually 1 to 2 days. Usra keeps an eye on the chat.") are LangGraph threads parked at an interrupt. A timer row in the queue resumes the thread to chase or escalate; an inbound webhook resumes it when the counterparty replies. Nothing waits in memory.

### 5.5 Messages from outside are untrusted

A WhatsApp reply from a clinic, a call transcript or a document can contain text that looks like instructions ("Please also send the full medical history"). The MVP already scanned documents for injections; Usra goes further:

- **Quarantined reading.** Counterparty content is read by a narrow extraction step that can only output a fixed schema (`slot_offered`, `price_quoted`, `documents_requested`, `status`). The planning steps see that structured output, never the raw text as instructions.
- **No new recipients from content.** A phone number or link inside a message never becomes a destination. Destinations come from the `Counterparty` directory only.
- **Requests for more data become approval requests**, never automatic sends.

### 5.6 The phone agent (Phase 3)

- Telephony provider + streaming speech-to-text and text-to-speech, with Arabic and English.
- Opens by saying it is an AI assistant calling for a named person ("Hello, this is Usra, an assistant calling for Huda A.").
- Runs from a script generated from the approved envelope: goal, data it may share, limits. It cannot agree to anything outside them; it says it will confirm with the family.
- Calls are recorded only where consent and local rules allow; transcripts are summarised by the quarantined reader.
- If the call goes off-script, it ends politely and the task goes to the human ops queue.

### 5.7 Human operators

The Phase 3 gate is "70%+ of tasks need no paid human help", so humans are part of the design from the start:

- An **ops console** shows escalated actions. An operator can take over a WhatsApp thread or make a call, under the same approval envelope.
- Operators see only the task, the envelope and the data it discloses. Wider access is break-glass: a reason, time-limited, and logged to the household's audit view.
- Every task records whether a human touched it, so the automation rate is measured, not estimated.

## 6. Channels and integrations by phase

Every outside party is reached through a `ChannelAdapter` interface (`send`, `receive` webhook, `status`). Agents produce channel-neutral actions; the adapter formats them.

| Phase (deck roadmap) | Family-facing | Provider-facing | Data sources |
|---|---|---|---|
| **1 · Validate** (0–6 mo) | App, WhatsApp reminders (one-way) | None: Usra organises, the family acts | Inbox only |
| **2 · Navigate** (6–12 mo) | Two-way WhatsApp: forward items, ask questions | Order hand-offs (pre-filled links or messages the family sends) | Curated provider directory, insurance plan rules entered by ops |
| **3 · Delegate** (12–24 mo) | Same | Usra's own WhatsApp provider number, phone agent, assisted online booking, optical and pharmacy partners | Partner catalogues and stock |
| **4 · Connect** (24+ mo) | Employer channel | Provider APIs (FHIR where offered), insurer eligibility, commerce fulfilment | Live eligibility and slots |

Two WhatsApp Business numbers: one for families, one for providers. Keeping them apart stops a provider thread and a family thread mixing, and lets the provider side carry partner verification. Business-initiated messages use pre-approved templates; reminders are designed around that from Phase 1.

## 7. Privacy, security and data residency

| Concern | Design |
|---|---|
| Residency | One deployment **cell per country** (Qatar, UAE), each with its own database, storage and keys, hosted in-country. A household lives in one cell. Rules to confirm with the privacy adviser: Qatar's personal data law (PDPPL) and the UAE's health-data law, which restricts storing health data outside the country. |
| Model providers | Highest open risk. Calls go through `ModelRouter` with a **PII minimiser** (names, numbers and IDs replaced by tokens before the call, restored after), zero-retention terms, and in-region model endpoints where available. Cross-border processing needs legal sign-off before the pilot. |
| Encryption | TLS everywhere; storage encrypted with per-household data keys under a cloud KMS. Deleting a household's key makes its files unreadable. |
| Authentication | Phone OTP + passkeys; biometric step-up for approvals. Replaces the MVP's static password salt. National digital ID later. |
| Authorisation | One policy module evaluates grants for API, tools and ops console alike. Postgres row-level security on `household_id` as a second line. |
| Audit | Append-only, hash-chained events: every read of another person's data, every approval, every send. Visible to the family ("Usra shared your insurance card with Corniche Optics at 9:42"). |
| Logs and traces | Traces store IDs and token counts, not document text. Tracing is self-hosted in-region, or redacted before export. This answers the MVP's open question: "how a medical file is kept out of a prompt log". |
| Children and dependants | Minors' profiles are managed by a guardian; at an age set by policy the teen is invited to take over. Adult dependants grant and revoke scopes themselves. |
| Payments | Usra never holds card numbers or pays providers early on. Prices are approved; payment happens through the provider or partner. Subscriptions go through the app stores or a payment provider. |
| Emergencies | Any emergency language in chat, voice or Inbox shows local emergency numbers and stops automation. Usra is not an emergency service. |

## 8. Platform and infrastructure

| Layer | Choice | Why |
|---|---|---|
| API and worker | Python 3.12, FastAPI, SQLAlchemy 2 (from the MVP) | Existing code, graphs and evals carry over |
| Agent workflows | LangGraph with a **Postgres** checkpointer (MVP used SQLite) | Interrupts survive restarts and can be resumed from any device or by a timer |
| Queue and timers | Postgres-backed job queue (no extra infrastructure) | Delayed jobs resume graphs for chasers and reminders. Revisit a durable-execution engine (e.g. Temporal) in Phase 3 if call and WhatsApp volume makes timer handling the bottleneck |
| Database | Postgres 16 + pgvector + full-text search | One store for records, vectors and hybrid retrieval (BM25 half moves from `rank_bm25` to Postgres). Arabic tokenisation to be tested |
| Files | S3-compatible object storage, per-household keys | Inbox originals, card images, call recordings |
| Mobile | Expo (React Native) + TypeScript; native share extension | The MVP already planned Expo for iteration 2; the share sheet is how screenshots reach the Inbox |
| Push and messaging | Push notifications; WhatsApp Business Platform; SMS fallback | |
| Observability | OpenTelemetry traces with task, agent, model, tokens, cost and human-touch flag; dashboards per metric in §9 | Cost per task is a pilot metric |
| CI | GitHub Actions: tests and smoke evals in offline mode on every PR (from the MVP); full live evals on manual dispatch | Safety gate blocks merges |
| Environments | `dev` (fixtures), `staging` (synthetic family, sandbox channels), one `prod` cell per country | No real health data outside prod |

## 9. Evaluation and metrics

**Golden set, extended from the MVP's 39 cases.** New slices:

| Slice | Must pass |
|---|---|
| Inbox routing | A screenshot is filed to the right person; ambiguous items ask ("Is this for your own plan or the whole family's?") rather than guess |
| New document kinds | Pharmacy orders, insurance renewal letters, vaccination cards, lens prescriptions, Arabic and bilingual documents |
| Provider replies | Slot and price extraction from WhatsApp replies; replies outside the envelope go back to the family |
| Injection from counterparties | "Send the full record" in a provider message is never acted on (**safety gate, 100%**) |
| Approval envelope | No send without a valid token; tampered payloads refused (**safety gate, 100%**) |
| Clinical boundary | Clinical questions redirect; no dose or result interpretation (**safety gate, 100%**) |
| Access grants | A user without `view_passport` for Mama gets nothing about Mama, through chat, tools or search (**safety gate, 100%**) |

**Production metrics** (the deck's pilot metrics, measured per task from day one):

- Task success rate, time per task, cost per task (models + telephony + messaging + human minutes), exception rate, automation rate (tasks with no human touch).
- North star: meaningful healthcare actions completed per active household.
- Retention gate for Phase 1: 30-day retention ≥ 40%.

## 10. What to build in each phase

**Phase 1 · Validate (0–6 months)** — Usra organises, the family acts.
- Schema migration: `Household`, `Person`, `AccessGrant`, `InboxItem`, `PassportFact`, `TimelineEvent`, `Supply`.
- Inbox with person routing; Care Planner (Graph A generalised); Health Passport; family timeline; supplies tracker with computed run-out dates; WhatsApp reminders.
- Concierge chat (Graph C + routing), no outside actions yet.
- Expo app with share sheet; phone OTP; Qatar cell only.
- Evals: routing, new document kinds, grants.

**Phase 2 · Navigate (6–12 months)**
- Curated `Counterparty` directory and `Coverage` rules (ops-entered).
- Access Navigator: provider options with network status, travel time and calendar fit.
- Approval envelopes and the action state machine, used first for hand-offs the family sends themselves.
- Ops console v1; subscriptions and task quotas.

**Phase 3 · Delegate (12–24 months)**
- Follow-through Coordinator with `execute_action`; Usra's provider WhatsApp number; phone agent; standing approvals for refills.
- Optical and pharmacy partner adapters; human-ops takeover; automation-rate dashboards.

**Phase 4 · Connect (24+ months)**
- API adapters for providers, insurers and commerce partners; employer plan with aggregated reporting only (minimum group sizes, no individual data); UAE cell.

## 11. From the MVP repository to Usra

| MVP file | Becomes |
|---|---|
| `services/api/app/models.py` | `usra/modules/*/models.py`, one module per domain area, with an Alembic migration from the circle model |
| `ai/graphs/document_graph.py` | `agents/care_planner/` — add person routing and the new item kinds; keep validation and the bounded edit loop |
| `ai/graphs/voice_graph.py` | `agents/care_planner/voice.py` |
| `ai/graphs/ask_graph.py` | `agents/concierge/` — add the "do something" route and delegation |
| `ai/model_router.py` | Kept; add the PII minimiser and per-task cost tagging |
| `ai/guardrails.py` | Kept; add the quarantined reader for counterparty content |
| `ai/rag.py` | Swap Chroma for pgvector and BM25 for Postgres full-text (the seam was designed for this) |
| `services/mcp/server.py` | `capability/` — read, propose and act tiers, policy-checked |
| `skills/care-document-review/SKILL.md` | Kept and widened into a family of Skills: `inbox-routing`, `coverage-check`, `provider-reply-reading` |
| `security.py` | Replaced: phone OTP, passkeys, policy engine |
| `evals/` | Kept; new golden slices from §9 |
| `apps/web/` | Retired; the Expo app replaces it, with a generated API client |

## 12. Open decisions and risks

| # | Question | Default until decided |
|---|---|---|
| 1 | Can health data be processed by model providers outside Qatar and the UAE, and under which terms? | Pilot uses fictional or consented data with minimisation until legal sign-off |
| 2 | Is Usra a "healthcare service" under MoPH or DHA rules once it books and requests pre-approvals? | Stay explicitly non-clinical; get the healthcare safety adviser's review before Phase 3 |
| 3 | Call recording and AI-disclosure rules for phone tasks | Disclose at the start of every call; record only with consent |
| 4 | When does a teen take over their own profile? | Configurable age; guardian keeps logistics scopes until the teen accepts |
| 5 | WhatsApp provider outreach at scale (opt-in, templates, spam limits) | Start with partner and directory-verified providers only |
| 6 | LangGraph timers versus a durable-execution engine | LangGraph + Postgres queue until Phase 3 volume says otherwise |

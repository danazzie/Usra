# Usra database schema (Phase 1)

PostgreSQL 16. Source of truth for the product rules: [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) §1, §4, §5.3, §7, §8, §10.

| File | What it does | Tested |
|---|---|---|
| `migrations/0001_core.sql` | Roles, schemas, every Phase 1 table, constraints, indexes, RLS, audit chain, quota and plan-limit triggers | Yes: applied to an empty PG 16.13 database |
| `migrations/0002_vector.sql` | `pgvector` extension, `document_chunks.embedding vector(1024)`, HNSW index | **No.** pgvector was not installed where the schema was tested |
| `tests/phase1_test.sql` | 101 checks: isolation, cross-household grants, minors, audit chain, plan limits, provenance | Yes: all pass |

Run the tests on a scratch database only:

```sh
createdb usra_scratch
psql -X -v ON_ERROR_STOP=1 -d usra_scratch -f db/migrations/0001_core.sql
psql -X -v ON_ERROR_STOP=1 -At -d usra_scratch -f db/tests/phase1_test.sql   # ends with "ALL TESTS PASSED"
```

## Tables (schema `usra`)

| Table | Purpose |
|---|---|
| `plans` | Plan limits as data: profiles, co-managers, Inbox docs/month, Usra tasks/month (`NULL` = unlimited). Seeded: free 1/0/5/0, individual 1/0/∞/10, family 6/1/∞/25 |
| `users` | A login: E.164 phone, locale `en`/`ar` (default `en`). Never hard-deleted; erasure anonymises the row |
| `user_passkeys` | WebAuthn credentials per user |
| `households` | Billing and sharing unit; `plan`, `country_code` (cell), `timezone` |
| `household_members` | Users in a household: `owner` (exactly one), `co_manager`, `member` |
| `persons` | A profile. Exactly one controller: `user_id` (an adult's own login) or `managed_by_user_id` (the guardian of a minor, or a proxy for an adult with no login). The controller must be a member of the household |
| `access_grants` | Per-person scopes for a user, possibly in another household. Revoked with `revoked_at`, never deleted; changing scopes means revoking and granting again |
| `inbox_items` | An uploaded file: the object-storage key (under `<household_id>/`), a hash, the status machine. `person_id` stays NULL until Usra knows whose it is |
| `extracted_items` | The Care Planner's drafts: kind, payload (values as written), page, verbatim quote, confidence, flags, review status |
| `passport_facts` | Approved records; each comes from exactly one approved extracted item |
| `coverages` | Insurer, plan, member number, card image keys; optional source extracted item |
| `timeline_events` | Events and series; `recurrence_rule` is an RFC 5545 RRULE as text; the scheduler sets `next_occurrence_at` |
| `supplies` | quantity, use_per_day, last_filled, directions as written; `runs_out_on` is a generated column |
| `document_chunks` | Retrieval text per page; `search_tsv` (English full-text); embedding added in 0002 |
| `chat_threads`, `chat_messages`, `chat_message_citations` | Concierge chat; each citation points to a chunk or a passport fact plus a quote |
| `usage_counters` | Monthly quota use per household and metric, in the household's time zone |
| `audit_events` | Append-only, hash-chained per household |

Schema `agent_runtime` is empty and has no RLS. It is for the LangGraph Postgres checkpointer and the job queue, whose libraries create their own tables. Run their `setup()` **at deploy time as `usra_owner`**; default privileges then give `usra_app` and `usra_worker` read and write access.

## Roles

| Role | Attributes | Used by |
|---|---|---|
| `usra_owner` | NOBYPASSRLS; owns all objects | Migrations (DDL). FORCE RLS means it sees nothing in tenant tables |
| `usra_authz` | BYPASSRLS; owns only the `SECURITY DEFINER` helpers; SELECT on the access tables | Nobody logs in as it |
| `usra_app` | NOBYPASSRLS, non-owner | api service |
| `usra_worker` | NOBYPASSRLS, non-owner, fewer write rights | worker / agents |
| `usra_ops` | BYPASSRLS; full DML except UPDATE/DELETE on `audit_events` | Billing plan changes, backfills, erasure, break-glass |

All of these are `NOLOGIN`. Ops creates `LOGIN` roles that are members of them (passwords come from the secret store, never from migrations).

**The worker can only draft.** It has no INSERT on `passport_facts`, `coverages`, `timeline_events`, `supplies` or `access_grants`, and cannot set review fields on `extracted_items`. Proposals are `extracted_items` rows (kinds include `appointment`, `renewal`, `order`); a person approves them through the api. The tests check this.

## RLS model and what the app must set

Policies key on the **acting user**, not the household, because access is per person and crosses households.

- In every transaction, before any query: `SELECT set_config('app.user_id', $1, true)`, with the user's uuid as a bind parameter. Do it in each transaction, never once per session (PgBouncer transaction pooling).
- The worker does the same with the user it acts for. The scheduler sweeps `usra.due_timeline_events()` and `usra.supplies_running_out()` return only ids and an `act_as_user_id`; the worker then reads the rows under RLS.
- If the setting is missing or `''` (left behind by an earlier pooled transaction), every policy returns zero rows. It fails closed; the tests check both cases.
- Pre-login lookups go through `usra.auth_find_user_by_phone()` and `usra.auth_find_passkey()` (api only). Sign-up: insert `users` with `id = app.user_id`, then call `usra.create_household(name, country, self_name)`. That creates a Free household, the owner membership and the self profile. Plan changes are ops/billing only.

What each user can see:

| Who | Sees |
|---|---|
| Self or manager of a person | Every scope for that person, implicitly |
| A grant's grantee | Only the granted scopes: `view_passport` → facts, coverages, timeline, supplies; `manage_timeline` → read and write those, plus approving facts; `view_documents` → inbox items, extracted items, chunks |
| Household members | The household, its members and the list of profiles. **Not** care data: a co-manager needs a grant from the person (or the guardian) |
| Uploader | Their item only while it is unassigned; once it is filed to a person, `view_documents` decides |
| Chat | The author, while they still hold `view_passport` for the thread's person |
| Audit | Owner and co-managers see the whole household log; a person sees events about themself; an actor sees their own events |

The helpers `usra.my_household_ids()`, `usra.my_person_ids(scope)` and `usra.my_administered_person_ids()` are `SECURITY DEFINER`, owned by `usra_authz`, with a pinned `search_path`. That way policies can read the access tables without recursion. Policies call them as `x IN (SELECT ...)`, which plans as one hashed subplan per query (checked with EXPLAIN).

Custom SQLSTATEs the api should map: `UQ001` quota exceeded, `UQ002` plan limit (profiles or co-managers), `UQ003` invalid Inbox status transition, `UQ004` audit is append-only, `UQ005` grant can only be revoked, `UQ006` a reviewed extracted item is frozen.

## Decisions and trade-offs

- **Cross-household references are impossible.** Every parent has `UNIQUE (household_id, id)`, and children use composite FKs.
- **Provenance is enforced by the database.** `passport_facts` references `extracted_items (household_id, id, person_id, review_status)` through a constant `source_review_status = 'approved'` column. A fact therefore has the same household and person as its draft, and the draft must be approved. A draft with a fact cannot be un-approved, and its document cannot be refiled to someone else. `extracted_items` and `document_chunks` reference `inbox_items (household_id, id, person_id)` with `ON UPDATE CASCADE`, so refiling a document that has only drafts moves its drafts and chunks with it.
- **Every grant has a history.** Grants cannot be deleted. Only `revoked_at`/`revoked_by` can change, and only once (trigger plus column privileges).
- **Plan limits use triggers with a per-household advisory lock,** so two concurrent inserts cannot both pass. Downgrading a plan that holds too many profiles is rejected. Upgrading Individual → Family only changes `households.plan`; no data moves.
- **Quotas are atomic.** `consume_quota()` does `INSERT ... ON CONFLICT DO UPDATE ... WHERE used < limit`. The Inbox quota is charged by a trigger on `inbox_items`. The `usra_tasks` metric is ready for Phase 2.
- **`runs_out_on` is a stored generated column, not a view.** Its inputs are immutable (`last_filled + floor(quantity / use_per_day)`), so it is always in sync, the same for the api, agents and SQL, and indexable for the scheduler sweep. "Days left" depends on today, so it is computed at read time. The cost is that changing the formula rewrites `supplies` (small table). `use_per_day` must be confirmed by a person, never inferred. Directions stay as written in `directions_as_written`.
- **The audit hash chain** is `row_hash = sha256(prev_hash || canonical_json)`. Genesis `prev_hash` is 32 zero bytes. `canonical_json` is a `jsonb_build_object` of household_id, seq, occurred_at (UTC, microseconds), actor fields, person_id, action, object, details. The trigger sets seq, hashes and time, ignoring client values. Writes are serialised per household with an advisory lock (4 concurrent writers, 200 rows: contiguous and valid). UPDATE, DELETE and TRUNCATE are blocked by privileges and by triggers, even for superusers. `usra.verify_audit_chain(household)` detects edited rows, re-hashed rows (at the next link) and middle deletions. **It cannot detect removal of the newest rows.** Anchor each household's head `(seq, row_hash)` outside the database (for example a daily write to WORM object storage).
- **Full-text search is English only** (Arabic deferred at the user's request). Adding Arabic later: this Postgres has the `arabic` Snowball configuration (it normalises alef forms and diacritics and strips ال, but it stems inconsistently, e.g. التأمين vs تأمين). It means a new generated column `to_tsvector('arabic', content)` plus a GIN index: a rewrite of `document_chunks`, cheap at pilot size. `users.locale` already accepts `ar`.
- **Vector search (0002).** RLS filters are applied after an HNSW scan, so a top-k query can return fewer than k rows for one person. At pilot size (100 households) an exact scan of one person's chunks is fast. If results thin out, look at pgvector's iterative index scans (0.8+; not verified here).
- **Unindexed FKs (deliberate).** FK columns that reference `users` and `plans` are not indexed (`created_by`, `approved_by`, ...). Those rows are never deleted, so no FK check ever scans them. Every other FK has an index.
- **IDs:** `uuid` with a `gen_random_uuid()` default; the app may supply UUIDv7. The audit table uses a `bigint` identity plus a per-household `seq`.

## Phase 2 sketch (not migrated)

| Table | Key columns | How Phase 1 supports it |
|---|---|---|
| `counterparties` (+ `counterparty_channels`, `counterparty_networks`) | Global directory edited by ops: kind, name, verified channels, network status per insurer and plan. No `household_id`; read-only to app roles | `coverages` gains a nullable `insurer_counterparty_id` (additive) |
| `tasks` | household_id, person_id, title, status, created_by, `quota_charged_at` | `consume_quota(household, 'usra_tasks')` when Usra first acts |
| `actions` | household_id, person_id, task_id, counterparty_id, channel, state (CHECK for the §5.4 machine), `payload jsonb`, `payload_sha256 bytea`, `UNIQUE (household_id, id, payload_sha256)` | Same composite-key pattern |
| `approvals` | household_id, person_id, action_id, `payload_sha256`, discloses text[], max_price numeric(12,2), currency, valid_until, step_up, signature, approved_by_user_id, standing + RRULE, revoked_at | FK `(household_id, action_id, payload_sha256) → actions` makes "the approval covers this exact payload" a database rule: changing an approved action's payload breaks the FK. Insert policy uses `my_person_ids('approve_actions')` (already a valid scope) |
| `conversation_turns` | household_id, action_id, direction, channel, raw_content (untrusted), extracted jsonb (quarantined reader output) | Append-only, same pattern as `audit_events` |

## Open questions for the product owner

1. **Who may approve passport facts for someone else?** I used `manage_timeline`, plus `view_documents` to see the source quote. Add a dedicated `manage_passport` scope?
2. **How many co-managers does the Family plan allow?** I assumed 1. The Employer plan is not seeded.
3. **Two parents:** `managed_by` holds one guardian. The second parent gets a grant from the first. Do we need multiple guardians?
4. **Household members can see each other's phone numbers** (users policy). Acceptable inside a family?
5. **Moving a person between households** (Huda joins Sara's Family plan) is not supported by the app role; it would be an ops procedure. Upgrading in place needs no move.
6. **One person per Inbox item.** Is that enough for a family-wide insurance letter, or do we need many-to-many in Phase 1?
7. **LangGraph checkpoints will contain health data outside RLS** in `agent_runtime`. What retention and TTL policy, and should checkpoints be encrypted?
8. **Creating `BYPASSRLS` roles needs a superuser-level admin.** Confirm the chosen in-country managed Postgres allows this and allows pgvector.
9. **The embedding model and its dimension** (1024 assumed in 0002).
10. **OTP challenges are not stored here.** Is that the auth service's job, or should they get a short-TTL table?

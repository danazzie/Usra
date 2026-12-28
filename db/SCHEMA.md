# Usra database schema (Phase 1 and the user stories of 19 December 2026)

PostgreSQL 16. Source of truth for the product rules: [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) §1, §4, §5.3, §7, §8, §10.

| File | What it does | Tested |
|---|---|---|
| `migrations/0001_core.sql` | Roles, schemas, every Phase 1 table, constraints, indexes, RLS, audit chain, quota and plan-limit triggers | Yes: applied to an empty PG 16.13 database |
| `migrations/0002_vector.sql` | `pgvector` extension, `document_chunks.embedding vector(1024)`, HNSW index | **No.** pgvector was not installed where the schema was tested |
| `migrations/0003_user_stories.sql` | Sign-up by mobile, email or username; family privacy and invitations; record filters and origins; prevention guidance; reminders; sharing with a doctor. Does not need 0002 | Yes: applied to an empty database and over existing Phase 1 data |
| `migrations/0004_leave_household.sql` | Leaving or being removed from a family: the person's records move with them | Yes: applied to an empty database and over existing Phase 1 data |
| `tests/phase1_test.sql` | 102 checks: isolation, cross-household grants, minors, audit chain, plan limits, provenance | Yes: all pass |
| `tests/user_stories_test.sql` | 86 checks: everything 0003 adds. Its guidance rules are invented test data | Yes: all pass |
| `tests/leave_household_test.sql` | 44 checks: leaving, removal, moving into another family, file moves | Yes: all pass |

Run the tests on a scratch database only:

```sh
createdb usra_base
psql -X -v ON_ERROR_STOP=1 -d usra_base -f db/migrations/0001_core.sql
psql -X -v ON_ERROR_STOP=1 -d usra_base -f db/migrations/0003_user_stories.sql
psql -X -v ON_ERROR_STOP=1 -d usra_base -f db/migrations/0004_leave_household.sql
createdb -T usra_base usra_t1 && createdb -T usra_base usra_t2 && createdb -T usra_base usra_t3   # one copy per test file
psql -X -v ON_ERROR_STOP=1 -At -d usra_t1 -f db/tests/phase1_test.sql         # ends with "ALL TESTS PASSED"
psql -X -v ON_ERROR_STOP=1 -At -d usra_t2 -f db/tests/user_stories_test.sql   # ends with "ALL TESTS PASSED"
psql -X -v ON_ERROR_STOP=1 -At -d usra_t3 -f db/tests/leave_household_test.sql # ends with "ALL TESTS PASSED"
```

## Tables (schema `usra`)

| Table | Purpose |
|---|---|
| `plans` | Plan limits as data: profiles, co-managers, Inbox docs/month, Usra tasks/month (`NULL` = unlimited). Seeded: free 1/0/5/0, individual 1/0/∞/10, family 6/5/∞/25 |
| `users` | A login: verified mobile, verified email, or username plus a mobile or email for recovery. Locale `en`/`ar` (default `en`; the app is English only for now). Never hard-deleted; erasure anonymises the row |
| `user_passkeys` | WebAuthn credentials per user |
| `households` | Billing and sharing unit; `plan`, `country_code` (cell), `timezone` |
| `household_members` | Users in a household: `owner` (exactly one; only marks who started the plan), `co_manager`, `member` |
| `household_invitations` | A hashed token, a role, an expiry of 30 days at most. The only way into a household is accepting one |
| `persons` | A profile. Exactly one controller: `user_id` (an adult's own login) or `managed_by_user_id` (the guardian of a minor, or a proxy for an adult with no login). The controller must be a member of the household. `sex` and `residence_country` are used only to match prevention guidance |
| `access_grants` | Per-person scopes for a user, possibly in another household. Revoked with `revoked_at`, never deleted; changing scopes means revoking and granting again |
| `inbox_items` | An uploaded file: the object-storage key (under `<household_id>/`), a hash, the status machine. `person_id` stays NULL until Usra knows whose it is |
| `extracted_items` | The Care Planner's drafts: kind, payload (values as written), page, verbatim quote, confidence, flags, review status |
| `passport_facts` | Approved records. `origin` is `document`, `voice_note` or `self_entered`, set by the database; `medical_field`, `result_type` and `occurred_on` drive the filters; `value_edited_at` marks a value a person corrected. "No known allergies" is an `allergy` row with `{"none_known": true}`; no row means "not recorded yet" |
| `medical_fields`, `result_types`, `prevention_items` | Public lists behind the filters and the guidance. Adding one is an insert |
| `coverages` | Insurer, plan, member number, card image keys; optional source extracted item |
| `timeline_events` | Events and series; `recurrence_rule` is an RFC 5545 RRULE as text; the scheduler sets `next_occurrence_at` |
| `supplies` | quantity, use_per_day, last_filled, directions as written; `runs_out_on` is a generated column; `expires_on` is the date on the pack |
| `guidance_rules` | Vaccines, boosters and check-ups by country, age and sex: short description, source link, interval, version, who approved the wording. **Empty on purpose** |
| `reminders` | Points at an appointment, supply, policy or approved rule; carries no text of its own. `scheduled → sent → acknowledged` ("Got it") or back to `scheduled` ("Remind me closer to the time") |
| `reminder_preferences`, `push_devices` | Per user: which reminders, how early, which phones |
| `document_shares`, `document_share_items` | A doctor's link or QR code: hashed token, chosen documents, expiry, cancel |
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
- Pre-login lookups go through `usra.auth_find_user_by_phone()`, `_by_email()`, `_by_username()` and `usra.auth_find_passkey()` (api only). Phone and email match only once verified; a username only finds the account to ask for a passkey. Sign-up: insert `users` with `id = app.user_id`, then call `usra.create_household(name, country, self_name)`. That creates a Free household, the owner membership and the self profile. Plan changes are ops/billing only.
- `SELECT *` on `users` and `persons` fails for the api and the worker: contact details, birth date, sex and country are closed columns. Read them with `usra.my_account()` (yourself) and `usra.person_basics()` (people whose record you may open). `INSERT ... RETURNING` must name open columns too.
- Joining a family: `usra.accept_household_invitation(sha256(token), name)`. Phones: `usra.register_push_device()`. The doctor's page: `usra.open_document_share(sha256(token))`, which logs each opening. Tokens must be random (at least 128 bits) and are never stored.
- Leaving: `usra.leave_household(household, to_household DEFAULT NULL)`. Removing someone: `usra.remove_household_member(household, user)`. A plain `DELETE` on `household_members` is refused. The worker copies moved files with `usra.pending_storage_moves()` and `usra.finish_storage_move()`; until a copy is done, read the file from its old key.
- More worker sweeps: `usra.guidance_due()`, `usra.supplies_expiring()`, `usra.due_reminders()`. The worker marks a reminder with `usra.mark_reminder()`; only a person can answer it.

What each user can see:

| Who | Sees |
|---|---|
| Self or manager of a person | Every scope for that person, implicitly |
| A grant's grantee | Only the granted scopes: `view_passport` → facts, coverages, timeline, supplies; `manage_timeline` → read and write those, plus approving facts; `view_documents` → inbox items, extracted items, chunks |
| Household members | The household and who is in it: names, relationship, whether a child. **Not** contact details, birth dates or care data. Managing the plan gives no access to anyone's record |
| Uploader | Their item only while it is unassigned; once it is filed to a person, `view_documents` decides |
| Chat | The author, while they still hold `view_passport` for the thread's person |
| Audit | Whoever manages the plan sees plan-level events; a person sees events about themself; an actor sees their own events |

The helpers `usra.my_household_ids()`, `usra.my_person_ids(scope)` and `usra.my_administered_person_ids()` are `SECURITY DEFINER`, owned by `usra_authz`, with a pinned `search_path`. That way policies can read the access tables without recursion. Policies call them as `x IN (SELECT ...)`, which plans as one hashed subplan per query (checked with EXPLAIN).

Custom SQLSTATEs the api should map: `UQ001` quota exceeded, `UQ002` plan limit (profiles or co-managers), `UQ003` invalid Inbox status transition, `UQ004` audit is append-only, `UQ005` grant can only be revoked, `UQ006` a reviewed extracted item is frozen, `UQ007` invalid reminder step, `UQ008` guidance not approved or not matching, `UQ009` invitation cannot be used, `UQ010` this person cannot leave or be removed (see below).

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

- **No guidance is shipped.** A rule needs a named approver before the app can see it, and approved wording is frozen: a change is a new version. `guidance_due_on()` compares plain dates, no model, and a trigger refuses any vaccine, booster or check-up reminder it would not produce itself. Missing age, sex (where the rule needs it) or country means no reminder.
- **Anyone can type an unverified contact,** so only verified ones are unique and can log in. Existing accounts with an unverified phone must verify it before they can log in by phone.
- **Records move with the person.** Leaving or being removed takes the person's own profile, the profiles they manage, their unsorted uploads and their general chats, with everything filed under those profiles, into a new plan of their own or into a family they have joined by invitation. The destination's plan limits apply: if it has no room, nothing moves. Sharing choices go with the records: anyone the person had shared with keeps that access until the person takes it back. The activity log stays in the old chain (unbroken), and the person still sees every entry about themself. Two kinds of link are deleted because they would point from one family into another: chat citations between people who now live apart, and documents of someone who stayed inside a doctor's link of someone who left. File keys change at once; the worker copies the files. Whoever started a plan cannot leave it while others are in it, and cannot be removed.
- **Co-managers have the same plan rights as whoever started the plan,** but cannot edit a child's profile they do not manage, or make themselves its guardian (0001 allowed that).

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
2. **How many people may manage a Family plan?** I assumed everyone in it: whoever started it plus 5 (`plans.max_co_managers`). The Employer plan is not seeded.
3. **Two parents:** `managed_by` holds one guardian. The second parent gets a grant from the first. Do we need multiple guardians?
4. **How long does a doctor's link last?** The database allows 30 days at most; the app must choose the actual time.
5. **Who pays for a plan created by a move?** A person who leaves or is removed gets the smallest plan that holds their profiles: Free for one, Family for a parent with children. I assumed that rather than block a removal. **And who takes over a plan** when the person who started it wants to leave? That needs a handover step (not built; ops can do it).
6. **One person per Inbox item.** Is that enough for a family-wide insurance letter, or do we need many-to-many in Phase 1?
7. **LangGraph checkpoints will contain health data outside RLS** in `agent_runtime`. What retention and TTL policy, and should checkpoints be encrypted?
8. **Creating `BYPASSRLS` roles needs a superuser-level admin.** Confirm the chosen in-country managed Postgres allows this and allows pgvector.
9. **The embedding model and its dimension** (1024 assumed in 0002).
10. **OTP challenges are not stored here.** Is that the auth service's job, or should they get a short-TTL table?
11. **Whose guidance, and who signs it off?** `guidance_rules` stays empty until there is an official source per country and a named clinician.
12. **What insurance covers** (vaccines, medicines, check-ups, and where) is not modelled: it needs real insurer rules first.

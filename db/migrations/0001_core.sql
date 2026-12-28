-- =============================================================================
-- Usra · 0001_core.sql · Phase 1 core schema (PostgreSQL 16)
--
-- Applies to an EMPTY database in one transaction. A failure rolls everything
-- back, so the file can simply be re-run after a fix.
--
-- Run as a superuser, or as an admin role that can create roles with
-- BYPASSRLS and can SET ROLE to usra_owner and usra_authz.
--   psql -v ON_ERROR_STOP=1 -f db/migrations/0001_core.sql
--
-- No pgvector here: see 0002_vector.sql.
-- Design notes: db/SCHEMA.md.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- -----------------------------------------------------------------------------
-- Roles (cluster-wide, so created only if missing)
--   usra_owner   owns every object; NOBYPASSRLS, so FORCE RLS applies to it too
--   usra_authz   owns the SECURITY DEFINER helper functions only; BYPASSRLS so
--                the policy helpers can read the grant tables without recursion
--   usra_app     the api service (non-owner, NOBYPASSRLS)
--   usra_worker  the worker/agents (non-owner, NOBYPASSRLS, fewer write rights)
--   usra_ops     migrations, backfills, billing changes, erasure (BYPASSRLS)
-- All are NOLOGIN; ops creates LOGIN roles that are members of them.
-- -----------------------------------------------------------------------------
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_owner')  THEN CREATE ROLE usra_owner  NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_authz')  THEN CREATE ROLE usra_authz  NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_app')    THEN CREATE ROLE usra_app    NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_worker') THEN CREATE ROLE usra_worker NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_ops')    THEN CREATE ROLE usra_ops    NOLOGIN; END IF;
END
$roles$;

-- Re-assert attributes every time, in case a role pre-existed with others.
-- Only a superuser may name SUPERUSER. On managed Postgres (Neon, for the cloud
-- demo) the admin is not one; roles it creates start NOSUPERUSER anyway.
DO $attrs$
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    ALTER ROLE usra_owner  NOSUPERUSER;
    ALTER ROLE usra_authz  NOSUPERUSER;
    ALTER ROLE usra_app    NOSUPERUSER;
    ALTER ROLE usra_worker NOSUPERUSER;
    ALTER ROLE usra_ops    NOSUPERUSER;
  END IF;
  ALTER ROLE usra_owner  NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ALTER ROLE usra_authz  BYPASSRLS   NOCREATEDB NOCREATEROLE;
  ALTER ROLE usra_app    NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ALTER ROLE usra_worker NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ALTER ROLE usra_ops    BYPASSRLS   NOCREATEDB NOCREATEROLE;
END
$attrs$;

-- Nothing this migration creates is executable by PUBLIC by default.
ALTER DEFAULT PRIVILEGES FOR ROLE usra_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE usra_authz REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- Schemas
--   usra           tenant data, every table under RLS
--   agent_runtime  LangGraph checkpointer + job queue tables, created by those
--                  libraries' own setup (run as usra_owner at deploy time).
--                  No RLS: it is not reachable by tenant queries. See SCHEMA.md.
-- -----------------------------------------------------------------------------
CREATE SCHEMA usra AUTHORIZATION usra_owner;
CREATE SCHEMA agent_runtime AUTHORIZATION usra_owner;

GRANT USAGE ON SCHEMA usra TO usra_app, usra_worker, usra_authz, usra_ops;
GRANT CREATE ON SCHEMA usra TO usra_authz;          -- revoked again at the end
GRANT USAGE ON SCHEMA agent_runtime TO usra_app, usra_worker, usra_ops;

SET LOCAL ROLE usra_owner;

ALTER DEFAULT PRIVILEGES IN SCHEMA agent_runtime
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO usra_app, usra_worker, usra_ops;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_runtime
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO usra_app, usra_worker, usra_ops;

-- =============================================================================
-- Tables
-- IDs are uuid (public in the mobile API; the app may generate UUIDv7).
-- Every tenant parent has UNIQUE (household_id, id) so children can use
-- composite FKs that make cross-household references impossible.
-- users and plans are never hard-deleted (users are anonymised), so actor
-- columns that reference them (created_by, approved_by, ...) are not indexed.
-- =============================================================================

-- Plans: limits live in data, not code. NULL limit = unlimited.
CREATE TABLE usra.plans (
  code                  text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,30}$'),
  display_name          text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  max_profiles          integer NOT NULL CHECK (max_profiles >= 1),
  max_co_managers       integer NOT NULL CHECK (max_co_managers >= 0),
  inbox_docs_per_month  integer CHECK (inbox_docs_per_month >= 0),
  usra_tasks_per_month  integer CHECK (usra_tasks_per_month >= 0),
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usra.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164         text CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_verified_at  timestamptz,
  display_name       text CHECK (char_length(display_name) BETWEEN 1 AND 100),
  locale             text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ar')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,                 -- erasure anonymises the row
  CONSTRAINT users_phone_e164_key UNIQUE (phone_e164),
  CONSTRAINT users_phone_present CHECK (deleted_at IS NOT NULL OR phone_e164 IS NOT NULL)
);

CREATE TABLE usra.user_passkeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES usra.users (id) ON DELETE CASCADE,
  credential_id  bytea NOT NULL CHECK (octet_length(credential_id) BETWEEN 16 AND 1023),
  public_key     bytea NOT NULL,
  sign_count     bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports     text[] NOT NULL DEFAULT '{}',
  label          text CHECK (char_length(label) <= 60),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,
  CONSTRAINT user_passkeys_credential_id_key UNIQUE (credential_id)
);
CREATE INDEX user_passkeys_user_id_idx ON usra.user_passkeys (user_id);

CREATE TABLE usra.households (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text CHECK (char_length(name) BETWEEN 1 AND 100),
  plan                text NOT NULL DEFAULT 'free' REFERENCES usra.plans (code),
  country_code        text NOT NULL CHECK (country_code IN ('QA', 'AE')),
  timezone            text NOT NULL DEFAULT 'Asia/Qatar' CHECK (char_length(timezone) <= 64),
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usra.household_members (
  household_id        uuid NOT NULL REFERENCES usra.households (id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES usra.users (id),
  role                text NOT NULL CHECK (role IN ('owner', 'co_manager', 'member')),
  invited_by_user_id  uuid REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, user_id)
);
CREATE UNIQUE INDEX household_members_one_owner_idx ON usra.household_members (household_id) WHERE role = 'owner';
CREATE INDEX household_members_user_id_idx ON usra.household_members (user_id);

-- A profile. Exactly one controller: its own login (user_id, adults) or a
-- manager (managed_by_user_id: guardian of a minor, or proxy for an adult
-- without a login). Both must be members of the person's household.
CREATE TABLE usra.persons (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL REFERENCES usra.households (id),
  user_id             uuid,
  managed_by_user_id  uuid,
  display_name        text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  relationship        text CHECK (char_length(relationship) <= 40),   -- label only, never used for access
  date_of_birth       date,
  is_minor            boolean NOT NULL DEFAULT false,
  archived_at         timestamptz,
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT persons_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT persons_user_id_key UNIQUE (user_id),                     -- one self profile per login
  CONSTRAINT persons_one_controller CHECK (num_nonnulls(user_id, managed_by_user_id) = 1),
  CONSTRAINT persons_minor_is_managed CHECK (NOT is_minor OR managed_by_user_id IS NOT NULL),
  CONSTRAINT persons_self_is_member FOREIGN KEY (household_id, user_id)
    REFERENCES usra.household_members (household_id, user_id),
  CONSTRAINT persons_manager_is_member FOREIGN KEY (household_id, managed_by_user_id)
    REFERENCES usra.household_members (household_id, user_id)
);
CREATE INDEX persons_managed_by_idx ON usra.persons (managed_by_user_id, household_id);

-- Per-person access, granted by the person (or their manager). Works across
-- households: grantee_user_id need not be a member of household_id.
-- Never deleted: revoke sets revoked_at. Changing scopes = revoke + new grant.
CREATE TABLE usra.access_grants (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  grantee_user_id     uuid NOT NULL REFERENCES usra.users (id),
  scopes              text[] NOT NULL,
  granted_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz,
  revoked_at          timestamptz,
  revoked_by_user_id  uuid REFERENCES usra.users (id),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  CONSTRAINT access_grants_scopes_valid CHECK (
    cardinality(scopes) >= 1
    AND scopes <@ ARRAY['view_passport', 'view_documents', 'manage_timeline', 'request_actions',
                        'approve_actions', 'act_by_phone', 'share_insurance_card']::text[]),
  CONSTRAINT access_grants_revoked_pair CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL)),
  CONSTRAINT access_grants_expiry_after_start CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE UNIQUE INDEX access_grants_one_active_idx ON usra.access_grants (person_id, grantee_user_id) WHERE revoked_at IS NULL;
CREATE INDEX access_grants_person_id_idx ON usra.access_grants (person_id);
CREATE INDEX access_grants_grantee_active_idx ON usra.access_grants (grantee_user_id) WHERE revoked_at IS NULL;

-- Anything dropped into the Inbox. The file lives in object storage under the
-- household's prefix (per-household key); only the key is stored here.
-- person_id is NULL until Usra or the uploader decides whose it is.
CREATE TABLE usra.inbox_items (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id         uuid NOT NULL REFERENCES usra.households (id),
  person_id            uuid,
  uploaded_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  source_channel       text NOT NULL CHECK (source_channel IN ('app_upload', 'share_sheet', 'camera', 'whatsapp', 'voice')),
  object_key           text NOT NULL CHECK (char_length(object_key) <= 1024),
  content_type         text NOT NULL CHECK (char_length(content_type) BETWEEN 1 AND 100),
  byte_size            bigint NOT NULL CHECK (byte_size > 0),
  content_sha256       bytea NOT NULL CHECK (octet_length(content_sha256) = 32),
  page_count           integer CHECK (page_count >= 1),
  original_filename    text CHECK (char_length(original_filename) <= 255),
  status               text NOT NULL DEFAULT 'received'
                         CHECK (status IN ('received', 'reading', 'needs_owner', 'needs_review', 'filed', 'rejected')),
  status_reason        text CHECK (char_length(status_reason) <= 500),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inbox_items_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT inbox_items_household_id_id_person_key UNIQUE (household_id, id, person_id),
  CONSTRAINT inbox_items_object_key_key UNIQUE (object_key),
  CONSTRAINT inbox_items_object_key_in_household CHECK (starts_with(object_key, household_id::text || '/')),
  CONSTRAINT inbox_items_person_known_when_routed CHECK (status NOT IN ('needs_review', 'filed') OR person_id IS NOT NULL),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id)
);
CREATE INDEX inbox_items_person_created_idx ON usra.inbox_items (person_id, created_at DESC);
CREATE INDEX inbox_items_uploader_created_idx ON usra.inbox_items (uploaded_by_user_id, created_at DESC);

-- Draft facts produced by the Care Planner. Values in payload are copied as
-- written (doses and schedules are text, never normalised).
-- person_id always equals the inbox item's person (composite FK, cascades on
-- refiling); it may be NULL while the inbox item's owner is unknown.
CREATE TABLE usra.extracted_items (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id         uuid NOT NULL,
  inbox_item_id        uuid NOT NULL,
  person_id            uuid,
  kind                 text NOT NULL CHECK (kind IN (
                         'medication', 'appointment', 'instruction', 'contact', 'observation', 'order',
                         'coverage', 'prescription_optical', 'immunisation_record', 'referral', 'renewal')),
  payload              jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  source_page          integer NOT NULL CHECK (source_page >= 1),
  source_quote         text NOT NULL CHECK (char_length(source_quote) BETWEEN 1 AND 2000),
  confidence           numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  flags                text[] NOT NULL DEFAULT '{}',
  extractor_version    text NOT NULL CHECK (char_length(extractor_version) BETWEEN 1 AND 100),
  review_status        text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  reviewed_by_user_id  uuid REFERENCES usra.users (id),
  reviewed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT extracted_items_household_id_id_person_key UNIQUE (household_id, id, person_id),
  CONSTRAINT extracted_items_household_id_id_person_status_key UNIQUE (household_id, id, person_id, review_status),
  CONSTRAINT extracted_items_review_pair CHECK ((reviewed_at IS NULL) = (reviewed_by_user_id IS NULL)),
  CONSTRAINT extracted_items_reviewed_when_decided CHECK ((review_status = 'pending') = (reviewed_at IS NULL)),
  CONSTRAINT extracted_items_person_when_approved CHECK (review_status <> 'approved' OR person_id IS NOT NULL),
  CONSTRAINT extracted_items_inbox_fk FOREIGN KEY (household_id, inbox_item_id)
    REFERENCES usra.inbox_items (household_id, id) ON DELETE CASCADE,
  CONSTRAINT extracted_items_inbox_person_fk FOREIGN KEY (household_id, inbox_item_id, person_id)
    REFERENCES usra.inbox_items (household_id, id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX extracted_items_inbox_item_idx ON usra.extracted_items (inbox_item_id);
CREATE INDEX extracted_items_review_queue_idx ON usra.extracted_items (person_id, created_at) WHERE review_status = 'pending';

-- Approved record. Only a human review creates one (usra_app only; the worker
-- has no INSERT). The 4-column FK forces: same household, same person, and an
-- extracted item whose review_status is 'approved'.
CREATE TABLE usra.passport_facts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id          uuid NOT NULL,
  person_id             uuid NOT NULL,
  extracted_item_id     uuid NOT NULL,
  source_review_status  text NOT NULL DEFAULT 'approved' CHECK (source_review_status = 'approved'),
  kind                  text NOT NULL CHECK (kind IN (
                          'medication', 'appointment', 'instruction', 'contact', 'observation', 'order',
                          'coverage', 'prescription_optical', 'immunisation_record', 'referral', 'renewal')),
  value                 jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object'),   -- as approved (reviewer may correct)
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  approved_by_user_id   uuid NOT NULL REFERENCES usra.users (id),
  approved_at           timestamptz NOT NULL DEFAULT now(),
  archived_at           timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT passport_facts_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT passport_facts_extracted_item_id_key UNIQUE (extracted_item_id),
  CONSTRAINT passport_facts_archived_pair CHECK ((status = 'archived') = (archived_at IS NOT NULL)),
  CONSTRAINT passport_facts_person_fk FOREIGN KEY (household_id, person_id)
    REFERENCES usra.persons (household_id, id),
  CONSTRAINT passport_facts_source_fk FOREIGN KEY (household_id, extracted_item_id, person_id, source_review_status)
    REFERENCES usra.extracted_items (household_id, id, person_id, review_status)
);
CREATE INDEX passport_facts_person_kind_idx ON usra.passport_facts (person_id, kind);

CREATE TABLE usra.coverages (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id              uuid NOT NULL,
  person_id                 uuid NOT NULL,
  insurer_name              text NOT NULL CHECK (char_length(insurer_name) BETWEEN 1 AND 150),
  plan_name                 text CHECK (char_length(plan_name) <= 150),
  member_number             text NOT NULL CHECK (char_length(member_number) BETWEEN 1 AND 64),
  policy_number             text CHECK (char_length(policy_number) <= 64),
  valid_from                date,
  valid_until               date,
  card_front_object_key     text CHECK (starts_with(card_front_object_key, household_id::text || '/')),
  card_back_object_key      text CHECK (starts_with(card_back_object_key, household_id::text || '/')),
  status                    text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  source_extracted_item_id  uuid,
  created_by_user_id        uuid NOT NULL REFERENCES usra.users (id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coverages_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT coverages_validity CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, source_extracted_item_id, person_id)
    REFERENCES usra.extracted_items (household_id, id, person_id)
);
CREATE INDEX coverages_person_idx ON usra.coverages (person_id);
CREATE INDEX coverages_source_idx ON usra.coverages (source_extracted_item_id) WHERE source_extracted_item_id IS NOT NULL;

-- One row per event or series. recurrence_rule is an RFC 5545 RRULE kept as
-- text; the scheduler (code, not a model) expands it in `timezone` and keeps
-- next_occurrence_at current.
CREATE TABLE usra.timeline_events (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id              uuid NOT NULL,
  person_id                 uuid NOT NULL,
  kind                      text NOT NULL CHECK (kind IN ('appointment', 'follow_up', 'delivery', 'refill', 'renewal', 'reminder', 'other')),
  title                     text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  notes                     text CHECK (char_length(notes) <= 2000),
  location                  text CHECK (char_length(location) <= 300),
  starts_at                 timestamptz NOT NULL,
  ends_at                   timestamptz,
  all_day                   boolean NOT NULL DEFAULT false,
  timezone                  text NOT NULL DEFAULT 'Asia/Qatar' CHECK (char_length(timezone) <= 64),
  recurrence_rule           text CHECK (char_length(recurrence_rule) <= 500
                              AND recurrence_rule ~ '^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Za-z0-9,:+-]+)*$'),
  next_occurrence_at        timestamptz,
  status                    text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled')),
  source_extracted_item_id  uuid,
  created_by_user_id        uuid NOT NULL REFERENCES usra.users (id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT timeline_events_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT timeline_events_ends_after_start CHECK (ends_at IS NULL OR ends_at >= starts_at),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, source_extracted_item_id, person_id)
    REFERENCES usra.extracted_items (household_id, id, person_id)
);
CREATE INDEX timeline_events_person_starts_idx ON usra.timeline_events (person_id, starts_at);
CREATE INDEX timeline_events_due_idx ON usra.timeline_events (next_occurrence_at) WHERE status = 'scheduled' AND next_occurrence_at IS NOT NULL;
CREATE INDEX timeline_events_source_idx ON usra.timeline_events (source_extracted_item_id) WHERE source_extracted_item_id IS NOT NULL;

-- Supplies. quantity = units on hand at last_filled; use_per_day is a count a
-- person confirmed (never inferred by a model); directions stay as written.
-- runs_out_on is a STORED generated column: inputs are immutable, so it is
-- always in sync and indexable for the scheduler's "running out" sweep.
-- "Days left" depends on today, so it is computed at read time.
CREATE TABLE usra.supplies (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id              uuid NOT NULL,
  person_id                 uuid NOT NULL,
  kind                      text NOT NULL CHECK (kind IN ('medicine', 'contact_lenses', 'hearing_aid_service', 'other')),
  name                      text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  directions_as_written     text CHECK (char_length(directions_as_written) <= 1000),
  unit                      text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 30),
  quantity                  numeric(10,2) NOT NULL CHECK (quantity > 0),
  use_per_day               numeric(12,6) CHECK (use_per_day > 0),
  last_filled               date NOT NULL,
  runs_out_on               date GENERATED ALWAYS AS (last_filled + floor(quantity / use_per_day)::integer) STORED,
  status                    text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'stopped')),
  source_extracted_item_id  uuid,
  created_by_user_id        uuid NOT NULL REFERENCES usra.users (id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplies_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT supplies_horizon CHECK (use_per_day IS NULL OR quantity / use_per_day <= 36500),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, source_extracted_item_id, person_id)
    REFERENCES usra.extracted_items (household_id, id, person_id)
);
CREATE INDEX supplies_person_idx ON usra.supplies (person_id);
CREATE INDEX supplies_runs_out_idx ON usra.supplies (runs_out_on) WHERE status = 'active' AND runs_out_on IS NOT NULL;
CREATE INDEX supplies_source_idx ON usra.supplies (source_extracted_item_id) WHERE source_extracted_item_id IS NOT NULL;

-- Retrieval chunks. Full-text is English only for now (Arabic deferred; adding
-- it later is a new generated column + GIN index, see SCHEMA.md). The
-- embedding column arrives in 0002_vector.sql.
CREATE TABLE usra.document_chunks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid NOT NULL,
  inbox_item_id  uuid NOT NULL,
  person_id      uuid,
  chunk_index    integer NOT NULL CHECK (chunk_index >= 0),
  page           integer NOT NULL CHECK (page >= 1),
  content        text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 8000),
  search_tsv     tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, content)) STORED,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_chunks_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT document_chunks_inbox_item_chunk_key UNIQUE (inbox_item_id, chunk_index),
  CONSTRAINT document_chunks_inbox_fk FOREIGN KEY (household_id, inbox_item_id)
    REFERENCES usra.inbox_items (household_id, id) ON DELETE CASCADE,
  CONSTRAINT document_chunks_inbox_person_fk FOREIGN KEY (household_id, inbox_item_id, person_id)
    REFERENCES usra.inbox_items (household_id, id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX document_chunks_person_idx ON usra.document_chunks (person_id);
CREATE INDEX document_chunks_search_idx ON usra.document_chunks USING gin (search_tsv);

-- Concierge chat. A thread belongs to the user who started it. A thread about
-- a person lives in that person's household (so it is erased with it).
CREATE TABLE usra.chat_threads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES usra.households (id),
  user_id       uuid NOT NULL REFERENCES usra.users (id),
  person_id     uuid,
  title         text CHECK (char_length(title) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_threads_household_id_id_key UNIQUE (household_id, id),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id)
);
CREATE INDEX chat_threads_user_updated_idx ON usra.chat_threads (user_id, updated_at DESC);
CREATE INDEX chat_threads_person_idx ON usra.chat_threads (person_id) WHERE person_id IS NOT NULL;

CREATE TABLE usra.chat_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL,
  thread_id     uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('user', 'assistant')),
  content       text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 20000),
  route         text CHECK (char_length(route) <= 40),     -- e.g. record_question, clinical_redirect
  model         text CHECK (char_length(model) <= 100),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_household_id_id_key UNIQUE (household_id, id),
  FOREIGN KEY (household_id, thread_id) REFERENCES usra.chat_threads (household_id, id) ON DELETE CASCADE
);
CREATE INDEX chat_messages_thread_created_idx ON usra.chat_messages (thread_id, created_at);

CREATE TABLE usra.chat_message_citations (
  household_id      uuid NOT NULL,
  message_id        uuid NOT NULL,
  ordinal           smallint NOT NULL CHECK (ordinal >= 1),
  chunk_id          uuid,
  passport_fact_id  uuid,
  quote             text NOT NULL CHECK (char_length(quote) BETWEEN 1 AND 2000),
  PRIMARY KEY (message_id, ordinal),
  CONSTRAINT chat_message_citations_one_source CHECK (num_nonnulls(chunk_id, passport_fact_id) = 1),
  FOREIGN KEY (household_id, message_id) REFERENCES usra.chat_messages (household_id, id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, chunk_id) REFERENCES usra.document_chunks (household_id, id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, passport_fact_id) REFERENCES usra.passport_facts (household_id, id)
);
CREATE INDEX chat_message_citations_chunk_idx ON usra.chat_message_citations (chunk_id) WHERE chunk_id IS NOT NULL;
CREATE INDEX chat_message_citations_fact_idx ON usra.chat_message_citations (passport_fact_id) WHERE passport_fact_id IS NOT NULL;

-- Quota counters, written only through usra.consume_quota().
CREATE TABLE usra.usage_counters (
  household_id  uuid NOT NULL REFERENCES usra.households (id) ON DELETE CASCADE,
  metric        text NOT NULL CHECK (metric IN ('inbox_docs', 'usra_tasks')),
  period_start  date NOT NULL CHECK (extract(day FROM period_start) = 1),
  used          integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, metric, period_start)
);

-- Append-only, hash-chained per household. seq, prev_hash, row_hash and
-- occurred_at are set by the trigger; caller values are ignored.
-- person_id has no FK on purpose: the log outlives an erased profile.
CREATE TABLE usra.audit_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  household_id   uuid NOT NULL REFERENCES usra.households (id),
  seq            bigint NOT NULL,
  occurred_at    timestamptz NOT NULL,
  actor_kind     text NOT NULL CHECK (actor_kind IN ('user', 'agent', 'ops', 'system')),
  actor_user_id  uuid REFERENCES usra.users (id),
  agent_name     text CHECK (char_length(agent_name) <= 60),
  person_id      uuid,
  action         text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]{2,79}$'),
  object_type    text CHECK (char_length(object_type) <= 60),
  object_id      text CHECK (char_length(object_id) <= 100),
  details        jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  prev_hash      bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  row_hash       bytea NOT NULL CHECK (octet_length(row_hash) = 32),
  CONSTRAINT audit_events_household_seq_key UNIQUE (household_id, seq),
  CONSTRAINT audit_events_actor_present CHECK (actor_kind NOT IN ('user', 'agent') OR actor_user_id IS NOT NULL),
  CONSTRAINT audit_events_agent_named CHECK ((actor_kind = 'agent') = (agent_name IS NOT NULL))
);
CREATE INDEX audit_events_person_idx ON usra.audit_events (person_id, occurred_at) WHERE person_id IS NOT NULL;

-- =============================================================================
-- Functions owned by usra_owner (SECURITY INVOKER)
-- =============================================================================

-- The acting user for this transaction. NULL when unset ('' after a pooled
-- transaction that set it locally) -> every policy returns no rows.
CREATE FUNCTION usra.current_user_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION usra.set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Canonical form hashed into the chain. Timestamps are rendered in UTC so the
-- hash does not depend on the session TimeZone. Documented in SCHEMA.md.
CREATE FUNCTION usra.audit_event_digest(e usra.audit_events) RETURNS bytea
LANGUAGE sql STABLE
AS $$
  SELECT sha256(e.prev_hash || convert_to(jsonb_build_object(
    'household_id', e.household_id,
    'seq',          e.seq,
    'occurred_at',  to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'actor_kind',   e.actor_kind,
    'actor_user_id', e.actor_user_id,
    'agent_name',   e.agent_name,
    'person_id',    e.person_id,
    'action',       e.action,
    'object_type',  e.object_type,
    'object_id',    e.object_id,
    'details',      e.details)::text, 'UTF8'))
$$;

CREATE FUNCTION usra.audit_events_block_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'UQ004', MESSAGE = 'audit_events is append-only';
END $$;

-- Inbox status machine: received -> reading -> needs_owner -> needs_review -> filed | rejected
CREATE FUNCTION usra.inbox_items_check_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF (OLD.status, NEW.status) NOT IN (
       ('received', 'reading'), ('received', 'rejected'),
       ('reading', 'received'), ('reading', 'needs_owner'), ('reading', 'needs_review'), ('reading', 'rejected'),
       ('needs_owner', 'reading'), ('needs_owner', 'needs_review'), ('needs_owner', 'rejected'),
       ('needs_review', 'needs_owner'), ('needs_review', 'filed'), ('needs_review', 'rejected'),
       ('filed', 'needs_review')) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ003',
      MESSAGE = format('invalid inbox status transition %s -> %s', OLD.status, NEW.status);
  END IF;
  RETURN NEW;
END $$;

-- Once reviewed, the provenance of an extracted item is frozen.
CREATE FUNCTION usra.extracted_items_freeze_reviewed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.review_status <> 'pending'
     AND (NEW.kind, NEW.payload, NEW.source_page, NEW.source_quote, NEW.confidence, NEW.flags, NEW.inbox_item_id)
         IS DISTINCT FROM
         (OLD.kind, OLD.payload, OLD.source_page, OLD.source_quote, OLD.confidence, OLD.flags, OLD.inbox_item_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ006', MESSAGE = 'a reviewed extracted item cannot be edited';
  END IF;
  RETURN NEW;
END $$;

-- Grants: only revocation is allowed, once, stamped with the server time.
CREATE FUNCTION usra.access_grants_only_revoke() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'a revoked grant cannot be changed; create a new grant';
  END IF;
  IF (NEW.household_id, NEW.person_id, NEW.grantee_user_id, NEW.scopes, NEW.granted_by_user_id, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.household_id, OLD.person_id, OLD.grantee_user_id, OLD.scopes, OLD.granted_by_user_id, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'grants are immutable except for revocation';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := now();
  END IF;
  RETURN NEW;
END $$;

-- =============================================================================
-- Functions owned by usra_authz (SECURITY DEFINER, BYPASSRLS owner).
-- They read the grant tables without going through RLS (no policy recursion)
-- and return only ids for the acting user. search_path is pinned.
-- =============================================================================
GRANT SELECT ON usra.users, usra.household_members, usra.persons, usra.access_grants,
                usra.households, usra.plans, usra.audit_events, usra.timeline_events, usra.supplies,
                usra.usage_counters TO usra_authz;
GRANT INSERT, UPDATE ON usra.usage_counters TO usra_authz;
GRANT INSERT ON usra.households, usra.household_members, usra.persons TO usra_authz;
GRANT EXECUTE ON FUNCTION usra.current_user_id() TO usra_authz, usra_app, usra_worker, usra_owner, usra_ops;
GRANT EXECUTE ON FUNCTION usra.audit_event_digest(usra.audit_events) TO usra_authz;

SET LOCAL ROLE usra_authz;

-- Households the acting user is a member of (optionally with given roles).
CREATE FUNCTION usra.my_household_ids(p_roles text[] DEFAULT NULL) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT m.household_id
  FROM usra.household_members m
  WHERE m.user_id = usra.current_user_id()
    AND (p_roles IS NULL OR m.role = ANY (p_roles))
$$;

-- Persons the acting user may access with p_scope (NULL = any scope):
-- their own profile, profiles they manage, and active, unexpired grants.
CREATE FUNCTION usra.my_person_ids(p_scope text DEFAULT NULL) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT p.id FROM usra.persons p
  WHERE p.user_id = usra.current_user_id() OR p.managed_by_user_id = usra.current_user_id()
  UNION
  SELECT g.person_id FROM usra.access_grants g
  WHERE g.grantee_user_id = usra.current_user_id()
    AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at > now())
    AND (p_scope IS NULL OR p_scope = ANY (g.scopes))
$$;

-- Persons the acting user controls (self or manager): may grant and revoke.
CREATE FUNCTION usra.my_administered_person_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT p.id FROM usra.persons p
  WHERE p.user_id = usra.current_user_id() OR p.managed_by_user_id = usra.current_user_id()
$$;

-- Sign-up: a household on the Free plan, the caller as owner, and (if the
-- caller has none yet) their self profile. Plan changes are billing/ops only.
CREATE FUNCTION usra.create_household(p_name text, p_country_code text, p_self_display_name text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_user uuid := usra.current_user_id();
  v_household uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'app.user_id is not set';
  END IF;
  INSERT INTO usra.households (name, plan, country_code, timezone, created_by_user_id)
  VALUES (p_name, 'free', p_country_code,
          CASE p_country_code WHEN 'AE' THEN 'Asia/Dubai' ELSE 'Asia/Qatar' END, v_user)
  RETURNING id INTO v_household;
  INSERT INTO usra.household_members (household_id, user_id, role) VALUES (v_household, v_user, 'owner');
  IF p_self_display_name IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM usra.persons WHERE user_id = v_user) THEN
    INSERT INTO usra.persons (household_id, user_id, display_name, relationship, created_by_user_id)
    VALUES (v_household, v_user, p_self_display_name, 'self', v_user);
  END IF;
  RETURN v_household;
END $$;

-- Atomically counts one unit of a monthly quota; raises UQ001 when exhausted.
CREATE FUNCTION usra.consume_quota(p_household_id uuid, p_metric text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_limit integer;
  v_tz text;
  v_period date;
  v_used integer;
BEGIN
  IF p_household_id NOT IN (SELECT usra.my_household_ids())
     AND NOT EXISTS (SELECT 1 FROM usra.persons p
                     WHERE p.household_id = p_household_id
                       AND p.id IN (SELECT usra.my_person_ids())) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'no access to this household';
  END IF;

  SELECT CASE p_metric WHEN 'inbox_docs' THEN pl.inbox_docs_per_month
                       WHEN 'usra_tasks' THEN pl.usra_tasks_per_month END,
         h.timezone
    INTO v_limit, v_tz
  FROM usra.households h JOIN usra.plans pl ON pl.code = h.plan
  WHERE h.id = p_household_id;

  v_period := date_trunc('month', now() AT TIME ZONE v_tz)::date;

  IF v_limit IS NOT NULL AND v_limit <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ001', MESSAGE = 'quota_exceeded',
      DETAIL = format('%s: plan allows 0 per month', p_metric);
  END IF;

  INSERT INTO usra.usage_counters AS c (household_id, metric, period_start, used)
  VALUES (p_household_id, p_metric, v_period, 1)
  ON CONFLICT (household_id, metric, period_start)
  DO UPDATE SET used = c.used + 1, updated_at = now()
     WHERE v_limit IS NULL OR c.used < v_limit
  RETURNING used INTO v_used;

  IF v_used IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ001', MESSAGE = 'quota_exceeded',
      DETAIL = format('%s: plan allows %s per month', p_metric, v_limit);
  END IF;
  RETURN v_used;
END $$;

CREATE FUNCTION usra.inbox_items_consume_quota() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  PERFORM usra.consume_quota(NEW.household_id, 'inbox_docs');
  RETURN NEW;
END $$;

-- Plan limits: active profiles and co-managers per household. Serialised per
-- household with an advisory lock so two concurrent inserts cannot both pass.
CREATE FUNCTION usra.enforce_plan_limits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_household uuid;
  v_plan text;
  v_max_profiles integer;
  v_max_co integer;
  v_profiles integer;
  v_co integer;
  v_adding_profile boolean := false;
  v_adding_co boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'persons' THEN
    IF NEW.archived_at IS NOT NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL AND OLD.household_id = NEW.household_id THEN RETURN NEW; END IF;
    v_household := NEW.household_id;
    v_adding_profile := true;
  ELSIF TG_TABLE_NAME = 'household_members' THEN
    IF NEW.role <> 'co_manager' OR (TG_OP = 'UPDATE' AND OLD.role = 'co_manager') THEN RETURN NEW; END IF;
    v_household := NEW.household_id;
    v_adding_co := true;
  ELSE -- households: plan change
    v_household := NEW.id;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('usra.plan_limits:' || v_household::text, 0));

  IF TG_TABLE_NAME = 'households' THEN
    v_plan := NEW.plan;
  ELSE
    SELECT h.plan INTO v_plan FROM usra.households h WHERE h.id = v_household;
  END IF;
  SELECT pl.max_profiles, pl.max_co_managers INTO v_max_profiles, v_max_co
  FROM usra.plans pl WHERE pl.code = v_plan;

  SELECT count(*) INTO v_profiles FROM usra.persons p
  WHERE p.household_id = v_household AND p.archived_at IS NULL;
  SELECT count(*) INTO v_co FROM usra.household_members m
  WHERE m.household_id = v_household AND m.role = 'co_manager';

  IF v_adding_profile THEN v_profiles := v_profiles + 1; END IF;
  IF v_adding_co THEN v_co := v_co + 1; END IF;

  IF v_profiles > v_max_profiles THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ002', MESSAGE = 'plan_limit_exceeded',
      DETAIL = format('plan %s allows %s profile(s); household would have %s', v_plan, v_max_profiles, v_profiles);
  END IF;
  IF v_co > v_max_co THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ002', MESSAGE = 'plan_limit_exceeded',
      DETAIL = format('plan %s allows %s co-manager(s); household would have %s', v_plan, v_max_co, v_co);
  END IF;
  RETURN NEW;
END $$;

-- Hash chain. Serialised per household; under READ COMMITTED each statement
-- inside this function sees rows committed while it waited for the lock.
-- (Under REPEATABLE READ a race fails on UNIQUE (household_id, seq): retry.)
CREATE FUNCTION usra.audit_events_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_seq bigint;
  v_hash bytea;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('usra.audit:' || NEW.household_id::text, 0));
  SELECT a.seq, a.row_hash INTO v_seq, v_hash
  FROM usra.audit_events a
  WHERE a.household_id = NEW.household_id
  ORDER BY a.seq DESC
  LIMIT 1;
  NEW.seq         := coalesce(v_seq, 0) + 1;
  NEW.prev_hash   := coalesce(v_hash, decode(repeat('00', 32), 'hex'));
  NEW.occurred_at := clock_timestamp();
  NEW.row_hash    := usra.audit_event_digest(NEW);
  RETURN NEW;
END $$;

-- Recomputes a household's chain. Callable by the household's owner or
-- co-manager (via the app) or by ops (no app.user_id, member of usra_ops).
CREATE FUNCTION usra.verify_audit_chain(p_household_id uuid)
RETURNS TABLE (ok boolean, rows_checked bigint, first_bad_seq bigint, problem text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  r usra.audit_events;
  v_prev bytea := decode(repeat('00', 32), 'hex');
  v_expected bigint := 1;
  v_n bigint := 0;
BEGIN
  IF usra.current_user_id() IS NULL THEN
    IF NOT pg_has_role(session_user, 'usra_ops', 'MEMBER') THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not allowed to verify this chain';
    END IF;
  ELSIF p_household_id NOT IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not allowed to verify this chain';
  END IF;

  FOR r IN SELECT * FROM usra.audit_events a WHERE a.household_id = p_household_id ORDER BY a.seq LOOP
    v_n := v_n + 1;
    IF r.seq <> v_expected THEN
      RETURN QUERY SELECT false, v_n, r.seq, format('sequence gap: expected %s (row deleted?)', v_expected);
      RETURN;
    END IF;
    IF r.prev_hash <> v_prev THEN
      RETURN QUERY SELECT false, v_n, r.seq, 'prev_hash does not match the previous row';
      RETURN;
    END IF;
    IF r.row_hash <> usra.audit_event_digest(r) THEN
      RETURN QUERY SELECT false, v_n, r.seq, 'row content does not match its hash';
      RETURN;
    END IF;
    v_prev := r.row_hash;
    v_expected := v_expected + 1;
  END LOOP;
  RETURN QUERY SELECT true, v_n, NULL::bigint, NULL::text;
END $$;

-- Cross-household sweeps for the worker's scheduler. Return ids only, plus
-- the user the worker should act as; the worker then reads under RLS.
CREATE FUNCTION usra.due_timeline_events(p_until timestamptz, p_limit integer DEFAULT 500)
RETURNS TABLE (event_id uuid, household_id uuid, person_id uuid, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT e.id, e.household_id, e.person_id, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.timeline_events e JOIN usra.persons p ON p.id = e.person_id
  WHERE e.status = 'scheduled' AND e.next_occurrence_at <= p_until
  ORDER BY e.next_occurrence_at
  LIMIT p_limit
$$;

CREATE FUNCTION usra.supplies_running_out(p_by date, p_limit integer DEFAULT 500)
RETURNS TABLE (supply_id uuid, household_id uuid, person_id uuid, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT s.id, s.household_id, s.person_id, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.supplies s JOIN usra.persons p ON p.id = s.person_id
  WHERE s.status = 'active' AND s.runs_out_on <= p_by
  ORDER BY s.runs_out_on
  LIMIT p_limit
$$;

-- Pre-authentication lookups for the api (no app.user_id exists yet).
CREATE FUNCTION usra.auth_find_user_by_phone(p_phone_e164 text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT u.id FROM usra.users u WHERE u.phone_e164 = p_phone_e164 AND u.deleted_at IS NULL $$;

CREATE FUNCTION usra.auth_find_passkey(p_credential_id bytea)
RETURNS TABLE (user_id uuid, public_key bytea, sign_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT k.user_id, k.public_key, k.sign_count
  FROM usra.user_passkeys k JOIN usra.users u ON u.id = k.user_id
  WHERE k.credential_id = p_credential_id AND u.deleted_at IS NULL
$$;

-- Trigger functions must be executable by the table owner to attach them.
GRANT EXECUTE ON FUNCTION usra.inbox_items_consume_quota(), usra.enforce_plan_limits(),
                          usra.audit_events_chain() TO usra_owner;
GRANT EXECUTE ON FUNCTION usra.my_household_ids(text[]), usra.my_person_ids(text),
                          usra.my_administered_person_ids()
  TO usra_app, usra_worker, usra_owner;
GRANT EXECUTE ON FUNCTION usra.create_household(text, text, text), usra.consume_quota(uuid, text),
                          usra.verify_audit_chain(uuid)
  TO usra_app;
GRANT EXECUTE ON FUNCTION usra.consume_quota(uuid, text) TO usra_worker;
GRANT EXECUTE ON FUNCTION usra.verify_audit_chain(uuid) TO usra_ops;
GRANT EXECUTE ON FUNCTION usra.due_timeline_events(timestamptz, integer),
                          usra.supplies_running_out(date, integer) TO usra_worker;
GRANT EXECUTE ON FUNCTION usra.auth_find_user_by_phone(text), usra.auth_find_passkey(bytea) TO usra_app;
-- auth_find_passkey reads user_passkeys
RESET ROLE;
SET LOCAL ROLE usra_owner;
GRANT SELECT ON usra.user_passkeys TO usra_authz;

-- =============================================================================
-- Triggers
-- =============================================================================
CREATE TRIGGER users_updated_at             BEFORE UPDATE ON usra.users             FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER households_updated_at        BEFORE UPDATE ON usra.households        FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER persons_updated_at           BEFORE UPDATE ON usra.persons           FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER inbox_items_updated_at       BEFORE UPDATE ON usra.inbox_items       FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER extracted_items_updated_at   BEFORE UPDATE ON usra.extracted_items   FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER passport_facts_updated_at    BEFORE UPDATE ON usra.passport_facts    FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER coverages_updated_at         BEFORE UPDATE ON usra.coverages         FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER timeline_events_updated_at   BEFORE UPDATE ON usra.timeline_events   FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER supplies_updated_at          BEFORE UPDATE ON usra.supplies          FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TRIGGER chat_threads_updated_at      BEFORE UPDATE ON usra.chat_threads      FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();

CREATE TRIGGER persons_plan_limits      BEFORE INSERT OR UPDATE OF archived_at, household_id ON usra.persons
  FOR EACH ROW EXECUTE FUNCTION usra.enforce_plan_limits();
CREATE TRIGGER household_members_plan_limits BEFORE INSERT OR UPDATE OF role ON usra.household_members
  FOR EACH ROW EXECUTE FUNCTION usra.enforce_plan_limits();
CREATE TRIGGER households_plan_limits   BEFORE UPDATE OF plan ON usra.households
  FOR EACH ROW EXECUTE FUNCTION usra.enforce_plan_limits();

CREATE TRIGGER inbox_items_quota        BEFORE INSERT ON usra.inbox_items
  FOR EACH ROW EXECUTE FUNCTION usra.inbox_items_consume_quota();
CREATE TRIGGER inbox_items_transition   BEFORE UPDATE OF status ON usra.inbox_items
  FOR EACH ROW EXECUTE FUNCTION usra.inbox_items_check_transition();
CREATE TRIGGER extracted_items_freeze   BEFORE UPDATE ON usra.extracted_items
  FOR EACH ROW EXECUTE FUNCTION usra.extracted_items_freeze_reviewed();
CREATE TRIGGER access_grants_only_revoke BEFORE UPDATE ON usra.access_grants
  FOR EACH ROW EXECUTE FUNCTION usra.access_grants_only_revoke();

CREATE TRIGGER audit_events_chain       BEFORE INSERT ON usra.audit_events
  FOR EACH ROW EXECUTE FUNCTION usra.audit_events_chain();
CREATE TRIGGER audit_events_no_update   BEFORE UPDATE OR DELETE ON usra.audit_events
  FOR EACH ROW EXECUTE FUNCTION usra.audit_events_block_change();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON usra.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION usra.audit_events_block_change();

-- =============================================================================
-- Row-level security. Policies key on the acting USER (app.user_id), because
-- access is per person and crosses households. No setting -> no rows.
-- Scope -> table:
--   view_passport    passport_facts, coverages, timeline_events, supplies (read)
--   manage_timeline  passport_facts (approve), coverages, timeline_events, supplies (write)
--   view_documents   inbox_items, extracted_items, document_chunks
-- Self and manager hold every scope implicitly.
-- =============================================================================
ALTER TABLE usra.users                  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.user_passkeys          ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.households             ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.household_members      ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.persons                ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.access_grants          ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.inbox_items            ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.extracted_items        ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.passport_facts         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.coverages              ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.timeline_events        ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.supplies               ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.document_chunks        ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.chat_threads           ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.chat_messages          ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.chat_message_citations ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.usage_counters         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.audit_events           ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
-- usra.plans is public reference data: no RLS.

-- users: yourself, people in your households, and people on either side of a
-- grant you can see.
CREATE POLICY users_select ON usra.users FOR SELECT USING (
  id = usra.current_user_id()
  OR id IN (SELECT m.user_id FROM usra.household_members m)
  OR id IN (SELECT g.grantee_user_id FROM usra.access_grants g)
  OR id IN (SELECT g.granted_by_user_id FROM usra.access_grants g));
CREATE POLICY users_insert ON usra.users FOR INSERT WITH CHECK (id = usra.current_user_id());
CREATE POLICY users_update ON usra.users FOR UPDATE
  USING (id = usra.current_user_id()) WITH CHECK (id = usra.current_user_id());

CREATE POLICY user_passkeys_own ON usra.user_passkeys FOR ALL
  USING (user_id = usra.current_user_id()) WITH CHECK (user_id = usra.current_user_id());

CREATE POLICY households_select ON usra.households FOR SELECT
  USING (id IN (SELECT usra.my_household_ids()));
CREATE POLICY households_update ON usra.households FOR UPDATE
  USING (id IN (SELECT usra.my_household_ids(ARRAY['owner'])))
  WITH CHECK (id IN (SELECT usra.my_household_ids(ARRAY['owner'])));

CREATE POLICY household_members_select ON usra.household_members FOR SELECT
  USING (household_id IN (SELECT usra.my_household_ids()));
CREATE POLICY household_members_insert ON usra.household_members FOR INSERT
  WITH CHECK (role <> 'owner' AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])));
CREATE POLICY household_members_update ON usra.household_members FOR UPDATE
  USING (role <> 'owner' AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner'])))
  WITH CHECK (role <> 'owner' AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner'])));
CREATE POLICY household_members_delete ON usra.household_members FOR DELETE
  USING (role <> 'owner' AND (user_id = usra.current_user_id()
                              OR household_id IN (SELECT usra.my_household_ids(ARRAY['owner']))));

-- persons: household members see the profile list (names only; care data is
-- per person); grantees see the profiles they were granted.
CREATE POLICY persons_select ON usra.persons FOR SELECT USING (
  household_id IN (SELECT usra.my_household_ids())
  OR id IN (SELECT usra.my_person_ids()));
CREATE POLICY persons_insert ON usra.persons FOR INSERT WITH CHECK (
  household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))
  AND created_by_user_id = usra.current_user_id()
  AND (user_id IS NULL OR user_id = usra.current_user_id()));
CREATE POLICY persons_update ON usra.persons FOR UPDATE
  USING (id IN (SELECT usra.my_administered_person_ids())
         OR (user_id IS NULL AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))))
  WITH CHECK (id IN (SELECT usra.my_administered_person_ids())
         OR (user_id IS NULL AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))));

CREATE POLICY access_grants_select ON usra.access_grants FOR SELECT USING (
  grantee_user_id = usra.current_user_id()
  OR person_id IN (SELECT usra.my_administered_person_ids()));
CREATE POLICY access_grants_insert ON usra.access_grants FOR INSERT WITH CHECK (
  person_id IN (SELECT usra.my_administered_person_ids())
  AND granted_by_user_id = usra.current_user_id()
  AND revoked_at IS NULL);
CREATE POLICY access_grants_revoke ON usra.access_grants FOR UPDATE
  USING (person_id IN (SELECT usra.my_administered_person_ids()) OR grantee_user_id = usra.current_user_id())
  WITH CHECK (revoked_by_user_id = usra.current_user_id());

-- The uploader sees an item only while it is unassigned; once filed to a
-- person, view_documents on that person decides (so revoking removes it).
CREATE POLICY inbox_items_select ON usra.inbox_items FOR SELECT USING (
  (person_id IS NULL AND uploaded_by_user_id = usra.current_user_id())
  OR person_id IN (SELECT usra.my_person_ids('view_documents')));
CREATE POLICY inbox_items_insert ON usra.inbox_items FOR INSERT WITH CHECK (
  uploaded_by_user_id = usra.current_user_id()
  AND ((person_id IS NULL AND household_id IN (SELECT usra.my_household_ids()))
       OR person_id IN (SELECT usra.my_person_ids('view_documents'))));
CREATE POLICY inbox_items_update ON usra.inbox_items FOR UPDATE
  USING ((person_id IS NULL AND uploaded_by_user_id = usra.current_user_id())
         OR person_id IN (SELECT usra.my_person_ids('view_documents')))
  WITH CHECK ((person_id IS NULL AND uploaded_by_user_id = usra.current_user_id())
              OR person_id IN (SELECT usra.my_person_ids('view_documents')));
CREATE POLICY inbox_items_delete ON usra.inbox_items FOR DELETE USING (
  (person_id IS NULL AND uploaded_by_user_id = usra.current_user_id())
  OR person_id IN (SELECT usra.my_administered_person_ids()));

CREATE POLICY extracted_items_select ON usra.extracted_items FOR SELECT USING (
  person_id IN (SELECT usra.my_person_ids('view_documents'))
  OR (person_id IS NULL AND inbox_item_id IN (
        SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id())));
CREATE POLICY extracted_items_insert ON usra.extracted_items FOR INSERT WITH CHECK (
  review_status = 'pending'
  AND (person_id IN (SELECT usra.my_person_ids('view_documents'))
       OR (person_id IS NULL AND inbox_item_id IN (
             SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id()))));
CREATE POLICY extracted_items_update ON usra.extracted_items FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('view_documents'))
         OR (person_id IS NULL AND inbox_item_id IN (
               SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id())))
  WITH CHECK (
    (review_status = 'pending'
     AND (person_id IN (SELECT usra.my_person_ids('view_documents'))
          OR (person_id IS NULL AND inbox_item_id IN (
                SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id()))))
    OR (review_status <> 'pending'
        AND reviewed_by_user_id = usra.current_user_id()
        AND person_id IN (SELECT usra.my_person_ids('view_documents'))
        AND person_id IN (SELECT usra.my_person_ids('manage_timeline'))));

CREATE POLICY passport_facts_select ON usra.passport_facts FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')));
CREATE POLICY passport_facts_insert ON usra.passport_facts FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline'))
              AND approved_by_user_id = usra.current_user_id());
CREATE POLICY passport_facts_update ON usra.passport_facts FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));

CREATE POLICY coverages_select ON usra.coverages FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')));
CREATE POLICY coverages_insert ON usra.coverages FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline'))
              AND created_by_user_id = usra.current_user_id());
CREATE POLICY coverages_update ON usra.coverages FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));

CREATE POLICY timeline_events_select ON usra.timeline_events FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport'))
         OR person_id IN (SELECT usra.my_person_ids('manage_timeline')));
CREATE POLICY timeline_events_insert ON usra.timeline_events FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline'))
              AND created_by_user_id = usra.current_user_id());
CREATE POLICY timeline_events_update ON usra.timeline_events FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));

CREATE POLICY supplies_select ON usra.supplies FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport'))
         OR person_id IN (SELECT usra.my_person_ids('manage_timeline')));
CREATE POLICY supplies_insert ON usra.supplies FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline'))
              AND created_by_user_id = usra.current_user_id());
CREATE POLICY supplies_update ON usra.supplies FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));

CREATE POLICY document_chunks_select ON usra.document_chunks FOR SELECT USING (
  person_id IN (SELECT usra.my_person_ids('view_documents'))
  OR (person_id IS NULL AND inbox_item_id IN (
        SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id())));
CREATE POLICY document_chunks_insert ON usra.document_chunks FOR INSERT WITH CHECK (
  person_id IN (SELECT usra.my_person_ids('view_documents'))
  OR (person_id IS NULL AND inbox_item_id IN (
        SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id())));
CREATE POLICY document_chunks_delete ON usra.document_chunks FOR DELETE USING (
  person_id IN (SELECT usra.my_person_ids('view_documents'))
  OR (person_id IS NULL AND inbox_item_id IN (
        SELECT i.id FROM usra.inbox_items i WHERE i.uploaded_by_user_id = usra.current_user_id())));

-- A thread about a person disappears when the author loses view_passport.
CREATE POLICY chat_threads_own ON usra.chat_threads FOR ALL
  USING (user_id = usra.current_user_id()
         AND (person_id IS NULL OR person_id IN (SELECT usra.my_person_ids('view_passport'))))
  WITH CHECK (user_id = usra.current_user_id()
              AND ((person_id IS NULL AND household_id IN (SELECT usra.my_household_ids()))
                   OR person_id IN (SELECT usra.my_person_ids('view_passport'))));

CREATE POLICY chat_messages_select ON usra.chat_messages FOR SELECT
  USING (thread_id IN (SELECT t.id FROM usra.chat_threads t));
CREATE POLICY chat_messages_insert ON usra.chat_messages FOR INSERT
  WITH CHECK (thread_id IN (SELECT t.id FROM usra.chat_threads t));

CREATE POLICY chat_message_citations_select ON usra.chat_message_citations FOR SELECT
  USING (message_id IN (SELECT m.id FROM usra.chat_messages m));
CREATE POLICY chat_message_citations_insert ON usra.chat_message_citations FOR INSERT WITH CHECK (
  message_id IN (SELECT m.id FROM usra.chat_messages m)
  AND (chunk_id IS NULL OR chunk_id IN (SELECT c.id FROM usra.document_chunks c))
  AND (passport_fact_id IS NULL OR passport_fact_id IN (SELECT f.id FROM usra.passport_facts f)));

CREATE POLICY usage_counters_select ON usra.usage_counters FOR SELECT
  USING (household_id IN (SELECT usra.my_household_ids()));

-- audit: the household's owner/co-managers see all of it; a person sees events
-- about themself (or a child they manage); an actor sees their own events.
CREATE POLICY audit_events_select ON usra.audit_events FOR SELECT USING (
  household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))
  OR person_id IN (SELECT usra.my_administered_person_ids())
  OR actor_user_id = usra.current_user_id());
CREATE POLICY audit_events_insert ON usra.audit_events FOR INSERT WITH CHECK (
  actor_user_id = usra.current_user_id()
  AND actor_kind IN ('user', 'agent')
  AND ((person_id IS NULL AND household_id IN (SELECT usra.my_household_ids()))
       OR EXISTS (SELECT 1 FROM usra.persons p
                  WHERE p.id = audit_events.person_id AND p.household_id = audit_events.household_id)));

-- =============================================================================
-- Privileges. RLS decides WHICH rows; these decide WHAT each role may do.
-- The worker (agents) can only create drafts: no INSERT on passport_facts,
-- coverages, timeline_events, supplies or access_grants, and it cannot set
-- review fields on extracted_items.
-- =============================================================================
GRANT SELECT ON ALL TABLES IN SCHEMA usra TO usra_app, usra_worker;

GRANT INSERT ON usra.users TO usra_app;
GRANT UPDATE (display_name, locale, phone_e164, phone_verified_at) ON usra.users TO usra_app;
GRANT INSERT, DELETE ON usra.user_passkeys TO usra_app;
GRANT UPDATE (sign_count, last_used_at, label) ON usra.user_passkeys TO usra_app;
GRANT UPDATE (name, timezone) ON usra.households TO usra_app;
GRANT INSERT, DELETE ON usra.household_members TO usra_app;
GRANT UPDATE (role) ON usra.household_members TO usra_app;
GRANT INSERT ON usra.persons TO usra_app;
GRANT UPDATE (display_name, relationship, date_of_birth, is_minor, managed_by_user_id, archived_at) ON usra.persons TO usra_app;
GRANT INSERT ON usra.access_grants TO usra_app;
GRANT UPDATE (revoked_at, revoked_by_user_id) ON usra.access_grants TO usra_app;
GRANT INSERT, DELETE ON usra.inbox_items TO usra_app;
GRANT UPDATE (person_id, status, status_reason, page_count) ON usra.inbox_items TO usra_app;
GRANT INSERT ON usra.extracted_items TO usra_app;
GRANT UPDATE (person_id, review_status, reviewed_by_user_id, reviewed_at) ON usra.extracted_items TO usra_app;
GRANT INSERT ON usra.passport_facts TO usra_app;
GRANT UPDATE (value, status, archived_at) ON usra.passport_facts TO usra_app;
GRANT INSERT ON usra.coverages, usra.timeline_events, usra.supplies TO usra_app;
GRANT UPDATE (insurer_name, plan_name, member_number, policy_number, valid_from, valid_until,
              card_front_object_key, card_back_object_key, status) ON usra.coverages TO usra_app;
GRANT UPDATE (kind, title, notes, location, starts_at, ends_at, all_day, timezone, recurrence_rule,
              next_occurrence_at, status) ON usra.timeline_events TO usra_app;
GRANT UPDATE (kind, name, directions_as_written, unit, quantity, use_per_day, last_filled, status) ON usra.supplies TO usra_app;
GRANT INSERT, DELETE ON usra.chat_threads TO usra_app;
GRANT UPDATE (title) ON usra.chat_threads TO usra_app;
GRANT INSERT ON usra.chat_messages, usra.chat_message_citations TO usra_app;
GRANT INSERT ON usra.audit_events TO usra_app;

GRANT UPDATE (person_id, status, status_reason, page_count) ON usra.inbox_items TO usra_worker;
GRANT INSERT ON usra.extracted_items TO usra_worker;
GRANT UPDATE (person_id, kind, payload, source_page, source_quote, confidence, flags) ON usra.extracted_items TO usra_worker;
GRANT INSERT, DELETE ON usra.document_chunks TO usra_worker;
GRANT UPDATE (next_occurrence_at) ON usra.timeline_events TO usra_worker;
GRANT INSERT ON usra.chat_messages, usra.chat_message_citations TO usra_worker;
GRANT INSERT ON usra.audit_events TO usra_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA usra TO usra_ops;
REVOKE UPDATE, DELETE ON usra.audit_events FROM usra_ops;

-- =============================================================================
-- Reference data
-- =============================================================================
INSERT INTO usra.plans (code, display_name, max_profiles, max_co_managers, inbox_docs_per_month, usra_tasks_per_month) VALUES
  ('free',       'Free',       1, 0, 5,    0),
  ('individual', 'Individual', 1, 0, NULL, 10),
  ('family',     'Family',     6, 1, NULL, 25);
-- 'employer' is added by a later migration once its terms are known.

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;

COMMIT;

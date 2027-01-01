-- =============================================================================
-- Usra · empties the demo family (FICTIONAL) so the seed files can fill it again
-- with today's dates. Run only by server/src/demo-refresh.ts, in the same
-- transaction as the seeds, so nobody ever sees the family half empty.
-- Every statement is limited to the one demo household, or to the fictional
-- clinics' own directory. Kept: the demo accounts (visitors stay signed in),
-- the household row, and its activity log, which is append-only.
-- A new table that belongs to a household must be added here: until it is, the
-- refresh fails and rolls back as soon as that table points at a row below.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TimeZone = 'Asia/Qatar';
\set hh   '5a5a0000-0000-4000-8000-0000000000aa'

-- Give back the clinic times that visitors booked as the demo family.
UPDATE usra.counterparty_slots SET taken_at = NULL
WHERE id::text IN (SELECT payload->>'slot_id' FROM usra.actions WHERE household_id = :'hh' AND kind IN ('book', 'change') AND state = 'confirmed');
UPDATE usra.counterparties SET network_checked = current_date - 20 WHERE fictional;

DELETE FROM usra.task_news_seen WHERE household_id = :'hh';
DELETE FROM usra.visit_questions WHERE household_id = :'hh';
DELETE FROM usra.helper_passes WHERE household_id = :'hh';
DELETE FROM usra.standing_orders WHERE household_id = :'hh';
DELETE FROM usra.task_handovers WHERE household_id = :'hh';      -- with what an operator opened
DELETE FROM usra.forms WHERE household_id = :'hh';
DELETE FROM usra.simple_links WHERE household_id = :'hh';
DELETE FROM usra.approvals WHERE household_id = :'hh';
DELETE FROM usra.conversation_turns WHERE household_id = :'hh';
DELETE FROM usra.actions WHERE household_id = :'hh';
DELETE FROM usra.tasks WHERE household_id = :'hh';
DELETE FROM usra.deliveries WHERE household_id = :'hh';
DELETE FROM usra.chat_threads WHERE household_id = :'hh';        -- with messages and citations
DELETE FROM usra.document_shares WHERE household_id = :'hh';     -- with their items
DELETE FROM usra.reminders WHERE household_id = :'hh';
DELETE FROM usra.passport_facts WHERE household_id = :'hh';
DELETE FROM usra.timeline_events WHERE household_id = :'hh';
DELETE FROM usra.supplies WHERE household_id = :'hh';
DELETE FROM usra.coverages WHERE household_id = :'hh';
DELETE FROM usra.inbox_items WHERE household_id = :'hh';         -- with extracted items and search chunks
DELETE FROM usra_files.stored_files WHERE object_key LIKE :'hh' || '/%';
DELETE FROM usra.storage_moves WHERE household_id = :'hh';
DELETE FROM usra.usage_counters WHERE household_id = :'hh';
DELETE FROM usra.household_invitations WHERE household_id = :'hh';
DELETE FROM usra.access_grants WHERE household_id = :'hh';
DELETE FROM usra.persons WHERE household_id = :'hh';
DELETE FROM usra.household_members WHERE household_id = :'hh';
COMMIT;

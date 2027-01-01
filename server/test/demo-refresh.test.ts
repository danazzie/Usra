// The nightly refresh of the live demo (src/demo-refresh.ts), on a scratch database that is made and
// dropped here. It is built as on Vercel: src/migrate.ts, run by an owner that is not a superuser.
// Then its demo family is made to look two weeks old, and a second family uses the same clinics.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { config } from '../src/config.ts';

const DB = 'usra_refresh_test';
const OWNER = 'usra_refresh_owner';
const HH = '5a5a0000-0000-4000-8000-0000000000aa';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const OTHER = { user: '0e0e0000-0000-4000-8000-000000000001', hh: '0e0e0000-0000-4000-8000-0000000000aa', person: '0e0e0000-0000-4000-8000-0000000000b1' };
const SECRET = randomBytes(24).toString('hex');
const url = `postgres://${OWNER}@/${DB}?host=${encodeURIComponent(config.pg.host)}&port=${config.pg.port}`;

const server = new pg.Client({ ...config.pg, database: 'postgres', user: 'postgres' });
let admin: pg.Client;
let app: typeof import('../src/app.ts').app;
let closeDb: () => Promise<void>;
let fresh: unknown;
const saraToken = randomBytes(32).toString('base64url');
const rows = async (sql: string, values: unknown[] = []) => (await admin.query(sql, values)).rows;
const call = (authorization?: string) => app.request('/cron/demo-refresh', { headers: authorization ? { authorization } : {} });

/** What the demo family looks like, without ids and clock times, which differ on every run. */
async function family() {
  const q = (sql: string) => rows(sql, [HH]);
  return {
    people: await q(`SELECT id, display_name, date_of_birth::text, user_id, managed_by_user_id FROM usra.persons WHERE household_id = $1 ORDER BY id`),
    members: await q(`SELECT user_id, role FROM usra.household_members WHERE household_id = $1 ORDER BY user_id`),
    accounts: await rows(`SELECT id, email, display_name FROM usra.users WHERE email LIKE '%@usra-demo.test' ORDER BY id`),
    grants: await q(`SELECT person_id, grantee_user_id, scopes FROM usra.access_grants WHERE household_id = $1 AND revoked_at IS NULL`),
    facts: await q(`SELECT person_id, kind, value, status, prevention_code, occurred_on::text, approved_at::date::text AS approved FROM usra.passport_facts WHERE household_id = $1 ORDER BY person_id, kind, value::text`),
    covers: await q(`SELECT person_id, member_number, valid_from::text, valid_until::text FROM usra.coverages WHERE household_id = $1 ORDER BY person_id`),
    events: await q(`SELECT person_id, title, starts_at, ends_at, next_occurrence_at, status FROM usra.timeline_events WHERE household_id = $1 ORDER BY starts_at, title`),
    supplies: await q(`SELECT person_id, name, last_filled::text, runs_out_on::text, expires_on::text FROM usra.supplies WHERE household_id = $1 ORDER BY name`),
    tasks: await q(`SELECT person_id, title, status, due_by::text, source_event_id IS NOT NULL AS sourced FROM usra.tasks WHERE household_id = $1 ORDER BY title`),
    actions: await q(`SELECT person_id, counterparty_id, state, scheduled_for, result->>'starts_at' AS result_at FROM usra.actions WHERE household_id = $1 ORDER BY counterparty_id, state, purpose`),
    turns: await q(`SELECT direction, content FROM usra.conversation_turns WHERE household_id = $1 ORDER BY content`),
    approvals: await q(`SELECT person_id, decision FROM usra.approvals WHERE household_id = $1 ORDER BY person_id`),
    questions: await q(`SELECT person_id, question, asked_at FROM usra.visit_questions WHERE household_id = $1 ORDER BY question`),
    deliveries: await q(`SELECT title, window_start, window_end, delivered_at FROM usra.deliveries WHERE household_id = $1 ORDER BY title`),
    clinics: await rows(`SELECT id, network_checked::text FROM usra.counterparties ORDER BY id`),
    // Which ones are taken is left as it is: the directory is shared, and other families book there too.
    times: await rows(`SELECT counterparty_id, starts_at, ends_at FROM usra.counterparty_slots WHERE starts_at >= current_date + 1 ORDER BY 1, 2`),
    documents: await q(`SELECT i.id, i.person_id, i.title, i.status, i.document_date::text, i.created_at::date::text AS added, encode(i.content_sha256, 'hex') AS hash,
        (SELECT count(*) FROM usra.extracted_items e WHERE e.inbox_item_id = i.id)::int AS found, (SELECT count(*) FROM usra.document_chunks k WHERE k.inbox_item_id = i.id)::int AS chunks,
        (SELECT sha256(s.data) = i.content_sha256 FROM usra_files.stored_files s WHERE s.object_key = i.object_key) AS stored
      FROM usra.inbox_items i WHERE i.household_id = $1 ORDER BY i.id`),
    leftovers: await q(`SELECT (SELECT count(*) FROM usra.inbox_items WHERE household_id = $1)::int AS inbox, (SELECT count(*) FROM usra.chat_threads WHERE household_id = $1)::int AS chats,
      (SELECT count(*) FROM usra.reminders WHERE household_id = $1)::int AS reminders, (SELECT count(*) FROM usra_files.stored_files WHERE object_key LIKE $1 || '/%')::int AS files`),
  };
}

/** Every row that is not the demo family's, with xmin: it changes even if a row is rewritten as it was. */
async function everyoneElse() {
  const out: Record<string, unknown[]> = {};
  const tables = await rows(`SELECT c.relname AS name, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'household_id') AS owned
    FROM pg_class c WHERE c.relnamespace = 'usra'::regnamespace AND c.relkind = 'r' ORDER BY 1`);
  for (const t of tables) {
    const where = t.owned ? `t.household_id <> '${HH}'`
      : t.name === 'households' ? `t.id <> '${HH}'`
      : t.name === 'users' ? `coalesce(t.email, '') NOT LIKE '%@usra-demo.test'`
      : t.name.startsWith('counterpart') ? 'false' : 'true';     // the clinic directory is shared, and checked in family()
    out[t.name] = await rows(`SELECT t.xmin::text, to_jsonb(t) AS row FROM usra.${t.name} t WHERE ${where} ORDER BY to_jsonb(t)::text`);
  }
  out.files = await rows(`SELECT xmin::text, object_key FROM usra_files.stored_files WHERE object_key NOT LIKE '${HH}/%'`);
  return out;
}

/** Moves every date of the demo family, and the clinics' times, into the past. */
async function age(days: number) {
  const columns = await rows(`SELECT table_name AS t, string_agg(format('%1$I = %1$I - interval ''${days} days''', column_name), ', ') AS sets
    FROM information_schema.columns WHERE table_schema = 'usra' AND data_type IN ('date', 'timestamp with time zone') AND is_generated = 'NEVER'
      AND (table_name IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'usra' AND column_name = 'household_id') OR table_name LIKE 'counterpart%')
      AND table_name NOT IN ('audit_events', 'usage_counters') GROUP BY table_name`);
  await admin.query(`SET session_replication_role = replica`);   // no triggers: this is only a change of clock
  for (const c of columns) {
    const where = c.t.startsWith('counterpart') ? 'true' : `household_id = '${HH}'`;
    // Far away and back, so that no clinic time lands on one that has not moved yet.
    await admin.query(`UPDATE usra.${c.t} SET ${c.sets.replaceAll(`${days} days`, `${days + 5000} days`)} WHERE ${where}`);
    await admin.query(`UPDATE usra.${c.t} SET ${c.sets.replaceAll(`${days} days`, '-5000 days')} WHERE ${where}`);
  }
  await admin.query(`UPDATE public.schema_migrations SET applied_at = applied_at - interval '${days} days'`);
  await admin.query(`SET session_replication_role = DEFAULT`);
}

async function dropAll() {
  await server.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.query(`DROP ROLE IF EXISTS ${OWNER}`);
}

before(async () => {
  await server.connect();
  await dropAll();
  // Like Neon's owner: no superuser, but it can make roles and bypass row-level security.
  await server.query(`CREATE ROLE ${OWNER} LOGIN CREATEROLE CREATEDB BYPASSRLS`);
  for (const role of ['usra_owner', 'usra_authz', 'usra_app', 'usra_worker', 'usra_ops']) await server.query(`GRANT ${role} TO ${OWNER} WITH ADMIN TRUE, INHERIT TRUE, SET TRUE`);
  await server.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
  admin = new pg.Client({ ...config.pg, database: DB, user: 'postgres' });
  await admin.connect();
  // Neon lets its owner install pgvector; a local PostgreSQL wants a superuser.
  if ((await rows(`SELECT 1 FROM pg_available_extensions WHERE name = 'vector'`)).length) await admin.query('CREATE EXTENSION vector');
  const env = { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: '' };
  execFileSync('npx', ['tsx', 'src/migrate.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, stdio: ['ignore', 'ignore', 'inherit'] });

  await admin.query(`SET TimeZone = 'Asia/Qatar'`);
  fresh = await family();

  // Another family, using the same clinics, rules and directory as the demo.
  await admin.query(`INSERT INTO usra.users (id, email, email_verified_at, display_name) VALUES ('${OTHER.user}', 'noor@example.test', now(), 'Noor');
    INSERT INTO usra.households (id, name, plan, country_code, timezone, created_by_user_id) VALUES ('${OTHER.hh}', 'Noor''s family', 'family', 'QA', 'Asia/Qatar', '${OTHER.user}');
    INSERT INTO usra.household_members (household_id, user_id, role) VALUES ('${OTHER.hh}', '${OTHER.user}', 'owner');
    INSERT INTO usra.persons (id, household_id, user_id, display_name, relationship, date_of_birth, sex, residence_country, is_minor, created_by_user_id)
      VALUES ('${OTHER.person}', '${OTHER.hh}', '${OTHER.user}', 'Noor', 'self', '1960-01-01', 'female', 'QA', false, '${OTHER.user}');
    INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, occurred_on)
      VALUES ('${OTHER.hh}', '${OTHER.person}', 'immunisation_record', '{"label": "Flu vaccine"}', 'self_entered', '${OTHER.user}', current_date - 20);
    INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, created_by_user_id)
      VALUES ('${OTHER.hh}', '${OTHER.person}', 'appointment', 'Her own appointment', now() + interval '3 days', '${OTHER.user}');
    INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, created_by_user_id)
      VALUES ('${OTHER.hh}', '${OTHER.person}', 'booking', 'Dental check-up', 'Dental check-up', 'dentist', '${OTHER.user}');
    INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, purpose)
      SELECT household_id, person_id, id, 'pearl-kids-dental', 'online_booking', 'book', '{"to": "pearl-kids-dental"}', 'Book it' FROM usra.tasks WHERE household_id = '${OTHER.hh}';
    INSERT INTO usra_files.stored_files (object_key, data) VALUES ('${OTHER.hh}/${OTHER.person}.txt', 'hers')`);
  await admin.query(`SET session_replication_role = replica;
    INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, due_on, remind_at)
      SELECT '${OTHER.hh}', '${OTHER.person}', 'check_up', id, current_date + 5, now() + interval '4 days' FROM usra.guidance_rules WHERE prevention_code = 'bowel_screening';
    SET session_replication_role = DEFAULT`);

  // What visitors leave behind in the demo family.
  await admin.query(`SELECT set_config('app.user_id', '${SARA}', true);
    UPDATE usra.users SET display_name = 'A visitor' WHERE id = '${SARA}';
    INSERT INTO usra.inbox_items (id, household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, content_sha256, byte_size)
      VALUES ('0f0f0000-0000-4000-8000-000000000001', '${HH}', '${OMAR}', '${SARA}', 'app_upload', '${HH}/0f0f0000-0000-4000-8000-000000000001.txt', 'text/plain', sha256('x'), 1);
    INSERT INTO usra_files.stored_files (object_key, data) VALUES ('${HH}/0f0f0000-0000-4000-8000-000000000001.txt', 'x');
    WITH t AS (INSERT INTO usra.chat_threads (household_id, user_id) VALUES ('${HH}', '${SARA}') RETURNING id)
      INSERT INTO usra.chat_messages (household_id, thread_id, role, content) SELECT '${HH}', id, 'user', 'hello' FROM t;
    UPDATE usra.timeline_events SET status = 'cancelled' WHERE household_id = '${HH}' AND title = 'Swimming'`);
  await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(saraToken).digest(), SARA]);
  await age(14);

  // The server itself, as on Vercel. db.ts reads these when it loads.
  process.env.DATABASE_URL = url;
  process.env.CRON_SECRET = SECRET;
  ({ app } = await import('../src/app.ts'));
  ({ closeDb } = await import('../src/db.ts'));
});
after(async () => {
  await closeDb?.();
  await admin?.end();
  await dropAll();
  await server.end();
});

test('only the cron, with its secret, can refresh the demo', async () => {
  const was = await family();
  assert.equal((await call()).status, 401);
  assert.equal((await call('Bearer wrong')).status, 401);
  assert.equal((await call(`Bearer ${saraToken}`)).status, 401, 'signed in as Sara is not enough');
  delete process.env.CRON_SECRET;
  assert.equal((await call('Bearer undefined')).status, 404, 'switched off without the setting');
  process.env.CRON_SECRET = SECRET;
  assert.deepEqual(await family(), was);
});

test('a two-week-old demo becomes as good as new, and nobody else’s rows are touched', async () => {
  const stale = await rows(`SELECT count(*)::int AS n FROM usra.counterparty_slots WHERE starts_at > current_date + 8`);
  assert.equal(stale[0].n, 0, 'the scratch database does look two weeks old');
  const others = await everyoneElse();
  assert.ok(others.reminders.length === 1 && others.actions.length === 1 && others.files.length === 1 && others.guidance_rules.length > 10);

  const r = await call(`Bearer ${SECRET}`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { refreshed: true });

  assert.deepEqual(await family(), fresh);
  assert.deepEqual(await everyoneElse(), others);
  const free = await rows(`SELECT c.id FROM usra.counterparties c WHERE c.channel = 'online_booking' AND c.kind <> 'insurer'
    AND NOT EXISTS (SELECT 1 FROM usra.counterparty_slots s WHERE s.counterparty_id = c.id AND s.taken_at IS NULL AND s.starts_at > current_date + 14)`);
  assert.deepEqual(free, [], 'every clinic has free times in the weeks ahead');
  const me = await app.request('/me', { headers: { authorization: `Bearer ${saraToken}` } });
  assert.equal(me.status, 200, 'a visitor stays signed in');
  assert.equal((await rows(`SELECT ok FROM usra.verify_audit_chain($1)`, [HH]))[0].ok, true);
});

test('a second call on the same day changes nothing', async () => {
  await admin.query(`UPDATE usra.timeline_events SET status = 'done' WHERE household_id = $1 AND title = 'Swimming'`, [HH]);
  const was = await family();
  assert.deepEqual(await (await call(`Bearer ${SECRET}`)).json(), { refreshed: false });
  assert.deepEqual(await family(), was);
});

test('if any step fails, the family stays as it was', async () => {
  await admin.query(`UPDATE public.schema_migrations SET applied_at = applied_at - interval '1 day' WHERE name = 'demo_refresh'`);
  await admin.query(`ALTER TABLE usra.deliveries ADD CONSTRAINT refuse CHECK (title <> 'Amlodipine 5 mg, 30 tablets') NOT VALID`);
  const was = await family();
  assert.equal((await call(`Bearer ${SECRET}`)).status, 500);
  assert.deepEqual(await family(), was);
  await admin.query(`ALTER TABLE usra.deliveries DROP CONSTRAINT refuse`);
  assert.deepEqual(await (await call(`Bearer ${SECRET}`)).json(), { refreshed: true });
  assert.deepEqual(await family(), fresh);
});

test('a clinic time booked as the demo family is free again after the refresh', async () => {
  const [slot] = await rows(`SELECT id FROM usra.counterparty_slots WHERE counterparty_id = 'pearl-kids-dental' AND taken_at IS NULL AND starts_at > current_date + 1 ORDER BY starts_at LIMIT 1`);
  await admin.query(`UPDATE usra.counterparty_slots SET taken_at = now() WHERE id = $1`, [slot.id]);
  await admin.query(`INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, purpose)
    SELECT household_id, person_id, id, 'pearl-kids-dental', 'online_booking', 'book', 'confirmed', jsonb_build_object('slot_id', $1::text), 'Book it' FROM usra.tasks WHERE household_id = $2 AND kind = 'booking' LIMIT 1`, [slot.id, HH]);
  // By hand, as the owner: this one is not limited to once a day.
  execFileSync('npx', ['tsx', 'src/demo-refresh-cli.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, DATABASE_URL_UNPOOLED: '' }, stdio: ['ignore', 'ignore', 'inherit'] });
  assert.equal((await rows(`SELECT taken_at FROM usra.counterparty_slots WHERE id = $1`, [slot.id]))[0].taken_at, null);
  assert.deepEqual(await family(), fresh);
});

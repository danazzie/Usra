// Keeps the live demo current. The demo family's dates are set relative to the day its seed ran,
// so on a database that is seeded once (Neon) they drift into the past. This empties the one
// fictional household and seeds it again with today's dates, in one transaction.
//   every night on Vercel    GET /cron/demo-refresh (src/routes/cron.ts)
//   by hand, as its owner    DATABASE_URL=… npm --prefix server run demo:refresh
import type { ClientBase } from 'pg';

import { addDemoDocuments } from './demo-documents.ts';
import { readSeed, withoutPsql } from './seed-files.ts';

const TZ = 'Asia/Qatar';
const MARKER = /^-- @refresh\b.*$/m;

/**
 * A seed file, to run inside the refresh's own transaction. Files that also fill tables shared by
 * every household (the clinic directory, the guidance rules) have a `-- @refresh` line: only what
 * is below it runs here. `partial` says the line must be there, so losing it is an error.
 */
function forRefresh(name: string, partial = false) {
  const sql = withoutPsql(readSeed(name));
  const at = sql.search(MARKER);
  if (partial !== at >= 0) throw new Error(`${name}.sql: ${partial ? 'the "-- @refresh" line is missing' : 'unexpected "-- @refresh" line'}`);
  return (partial ? sql.slice(at) : sql).replace(/^(BEGIN|COMMIT);$/gm, '');
}

/**
 * db: a connection as the database owner, inside a transaction that the caller commits.
 * onceADay: do nothing if the demo was already refreshed today (Qatar time).
 */
export async function refreshDemo(db: ClientBase, { onceADay }: { onceADay: boolean }): Promise<{ refreshed: boolean }> {
  await db.query(`SET LOCAL TimeZone = '${TZ}'; SET LOCAL lock_timeout = '15s'; SET LOCAL statement_timeout = '60s'`);
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('usra.demo_refresh', 0))`);
  const done = new Map((await db.query<{ name: string; today: boolean }>(
    `SELECT name, applied_at::date = current_date AS today FROM public.schema_migrations WHERE name IN ('seed', 'seed_more', 'seed_stories', 'seed_agent_stories', 'seed_documents', 'demo_refresh')`)).rows.map((r) => [r.name, r.today]));
  // Only ever refreshes a demo family that is there: it never adds one to some other database.
  if (!done.has('seed')) throw new Error('This database has no demo family.');
  if (onceADay && done.get('demo_refresh')) return { refreshed: false };

  await db.query(forRefresh('demo_clear'));
  await db.query(forRefresh('demo_family'));
  await db.query(forRefresh('demo_history'));
  await db.query(forRefresh('demo_actions', true));
  await db.query(forRefresh('demo_guidance', true));
  if (done.has('seed_more')) await db.query(forRefresh('demo_more'));
  if (done.has('seed_stories')) await db.query(forRefresh('demo_stories'));
  if (done.has('seed_agent_stories')) await db.query(forRefresh('demo_agent_stories'));
  if (done.has('seed_documents')) await addDemoDocuments(db);
  await db.query(`INSERT INTO public.schema_migrations (name) VALUES ('demo_refresh') ON CONFLICT (name) DO UPDATE SET applied_at = now()`);
  return { refreshed: true };
}

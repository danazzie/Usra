// Applies db/migrations and seeds the demo family once, on a database given by DATABASE_URL
// (Neon, from the Vercel build). The same steps as `scripts/db.sh setup` on the Mac, without psql.
//   npm --prefix server run db:migrate
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import pg from 'pg';

import { config } from './config.ts';
import { addDemoDocuments, laterDocuments } from './demo-documents.ts';
import { refreshDemo } from './demo-refresh.ts';
import { withoutPsql } from './seed-files.ts';

// The direct address where there is one (Neon's pooler can lose session settings between queries).
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.log('No DATABASE_URL: skipping migrations.');
  process.exit(0);
}

const dir = path.join(config.root, 'db');
const client = new pg.Client({ connectionString: url });
await client.connect();
const one = async (sql: string, values: unknown[] = []) => (await client.query(sql, values)).rows[0];

/**
 * Each migration file runs as psql would run it: the files open and commit their own
 * transactions. A file with CREATE INDEX CONCURRENTLY (0002) cannot run as one multi-statement
 * query, so it goes statement by statement (it has no function bodies, so `;` ends a statement).
 */
async function apply(name: string, sql: string) {
  if (await one('SELECT 1 AS ok FROM public.schema_migrations WHERE name = $1', [name])) return;
  try {
    if (/CONCURRENTLY/.test(sql.replace(/--.*$/gm, ''))) {
      for (const statement of sql.replace(/--.*$/gm, '').split(/;\s*$/m).map((x) => x.trim()).filter(Boolean)) await client.query(statement);
    } else {
      await client.query(sql);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(`${name}: ${(error as Error).message}`);
  }
  await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [name]);
  console.log(`applied ${name}`);
}

try {
  // On Neon the owner is not a superuser: roles it creates must be granted back to it, so the
  // migrations can SET ROLE usra_owner and the server can SET LOCAL ROLE usra_app.
  await client.query(`SET createrole_self_grant = 'set, inherit'`);
  await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  for (const file of readdirSync(path.join(dir, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    if (file === '0002_vector.sql' && !(await one(`SELECT 1 AS ok FROM pg_available_extensions WHERE name = 'vector'`))) {
      console.log(`skip ${file} (pgvector not available; search uses full text)`);
      continue;
    }
    await apply(file, readFileSync(path.join(dir, 'migrations', file), 'utf8'));
  }
  // The demo family, once.
  const seeds = ['demo_family', 'demo_history', 'demo_actions', 'demo_guidance'];
  const sql = seeds.map((s) => withoutPsql(readFileSync(path.join(dir, 'seed', `${s}.sql`), 'utf8'))).join('\n;\n');
  await apply('seed', sql);
  // Added later: also reaches databases that were seeded before it existed.
  await apply('seed_more', withoutPsql(readFileSync(path.join(dir, 'seed', 'demo_more.sql'), 'utf8')));
  await apply('seed_stories', withoutPsql(readFileSync(path.join(dir, 'seed', 'demo_stories.sql'), 'utf8')));
  await apply('seed_agent_stories', withoutPsql(readFileSync(path.join(dir, 'seed', 'demo_agent_stories.sql'), 'utf8')));
  for (const [marker, only] of [['seed_documents', undefined], ...laterDocuments] as const) {
    if (await one('SELECT 1 AS ok FROM public.schema_migrations WHERE name = $1', [marker])) continue;
    await client.query('BEGIN');
    try {
      // A demo that still has the letter in Arabic starts afresh, as it does every night, with the one in English.
      if (marker === 'seed_documents_knee' && await one(`SELECT 1 AS ok FROM public.schema_migrations WHERE name = 'seed_documents_arabic'`)) await refreshDemo(client, { onceADay: false });
      else await addDemoDocuments(client, undefined, only);
      await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [marker]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`${marker}: ${(error as Error).message}`);
    }
    console.log(`applied ${marker}`);
  }
} finally {
  await client.end();
}

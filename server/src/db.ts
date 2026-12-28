import pg from 'pg';

import { config } from './config.ts';

// A DATE column is a calendar day, not a moment: keep it as 'YYYY-MM-DD' so no time zone can shift it.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

// The api connects as usra_api (member of usra_app); agents as usra_agent
// (member of usra_worker). Row-level security does the rest.
const pools = {
  app: new pg.Pool({ ...config.pg, user: 'usra_api', max: 10 }),
  worker: new pg.Pool({ ...config.pg, user: 'usra_agent', max: 5 }),
};

// A connection closed by the database (for example by `scripts/db.sh reset`) must not stop the
// server: the pool drops it and opens a fresh one on the next request.
for (const pool of Object.values(pools)) pool.on('error', (error) => console.warn('database connection closed:', error.message));

export type Db = pg.PoolClient;
type Role = keyof typeof pools;

/**
 * Runs fn in one transaction acting as userId: app.user_id is set with
 * set_config(..., true), so it ends with the transaction (safe with pooling).
 * userId null = no acting user (only the pre-login functions work then).
 */
export async function tx<T>(userId: string | null, fn: (db: Db) => Promise<T>, role: Role = 'app'): Promise<T> {
  const client = await pools[role].connect();
  try {
    await client.query('BEGIN');
    if (userId) await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export const asUser = <T>(userId: string, fn: (db: Db) => Promise<T>) => tx(userId, fn, 'app');
/** Agents act for a person and can only draft. */
export const asAgent = <T>(userId: string, fn: (db: Db) => Promise<T>) => tx(userId, fn, 'worker');

export async function closeDb() {
  await Promise.all(Object.values(pools).map((p) => p.end()));
}

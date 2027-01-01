import pg from 'pg';

import { config } from './config.ts';

// A DATE column is a calendar day, not a moment: keep it as 'YYYY-MM-DD' so no time zone can shift it.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

// On the Mac the api connects as usra_api (member of usra_app) and agents as usra_agent
// (member of usra_worker). In the cloud (DATABASE_URL, e.g. Neon on Vercel) there is one
// login, the database owner, and every transaction switches to usra_app or usra_worker
// with SET LOCAL ROLE, so row-level security applies exactly as it does on the Mac.
const cloud = process.env.DATABASE_URL;
const cloudPool = cloud ? new pg.Pool({ connectionString: cloud, max: 5 }) : null;
const pools = cloudPool
  ? { app: cloudPool, worker: cloudPool }
  : {
      app: new pg.Pool({ ...config.pg, user: 'usra_api', max: 10 }),
      worker: new pg.Pool({ ...config.pg, user: 'usra_agent', max: 5 }),
    };
const cloudRole = { app: 'usra_app', worker: 'usra_worker' } as const;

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
    if (cloudPool) await client.query(`SET LOCAL ROLE ${cloudRole[role]}`);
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

/**
 * Cloud only: a query as the database owner, for the uploaded-file bytes (usra_files.stored_files,
 * which the app roles cannot reach). Callers check access through the inbox row first, as they do
 * for files on disk.
 */
export async function ownerQuery<R extends pg.QueryResultRow>(sql: string, values: unknown[]) {
  if (!cloudPool) throw new Error('ownerQuery is only for the cloud database');
  return cloudPool.query<R>(sql, values);
}
/** Cloud only: one transaction as the database owner, for the demo refresh (src/demo-refresh.ts). */
export async function ownerTx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  if (!cloudPool) throw new Error('ownerTx is only for the cloud database');
  const client = await cloudPool.connect();
  try {
    await client.query('BEGIN');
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
export const inCloud = Boolean(cloudPool);

export async function closeDb() {
  await Promise.all([...new Set(Object.values(pools))].map((p) => p.end()));
}

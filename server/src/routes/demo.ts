// Milestone 7: start the demo again from the phone. Only on the Mac, only when
// USRA_DEMO_RESET=1 in server/.env, and only for someone in the fictional demo family.
// It runs `scripts/db.sh reset` (drops and rebuilds the database, deletes uploads),
// then keeps the caller signed in so the presenter can carry on.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';

import { Hono } from 'hono';

import type { AuthEnv } from '../auth.ts';
import { config } from '../config.ts';
import { asUser } from '../db.ts';
import { bad, notFound } from '../errors.ts';

export const demoRoutes = new Hono<AuthEnv>();
const run = promisify(execFile);
const DEMO_HOUSEHOLD = '5a5a0000-0000-4000-8000-0000000000aa';
const dbScript = path.join(config.root, 'scripts/db.sh');
let resetting = false;

const enabled = () => process.env.USRA_DEMO_RESET === '1';
const inDemoFamily = (userId: string) => asUser(userId, async (db) =>
  (await db.query(`SELECT 1 FROM usra.persons WHERE household_id = $1 AND (user_id = $2 OR managed_by_user_id = $2)`, [DEMO_HOUSEHOLD, userId])).rowCount! > 0);

demoRoutes.get('/', async (c) => c.json({ canReset: enabled() && await inDemoFamily(c.get('userId')) }));

demoRoutes.post('/reset', async (c) => {
  const userId = c.get('userId');
  if (!enabled() || !(await inDemoFamily(userId))) throw notFound();
  if (resetting) throw bad('The demo is already starting again. Wait a few seconds.');
  resetting = true;
  try {
    await run('bash', [dbScript, 'reset'], { timeout: 120_000 });
    // The demo users keep their ids, so the same session works again.
    const token = c.req.header('authorization')!.slice(7);
    const hash = createHash('sha256').update(token).digest('hex');
    await insertSession(hash, userId);
  } finally {
    resetting = false;
  }
  return c.json({ ok: true });
});

/** Both values come from the server itself (a SHA-256 hex digest and a signed-in user's id), never from the request body. */
async function insertSession(hashHex: string, userId: string) {
  if (!/^[0-9a-f]{64}$/.test(hashHex) || !/^[0-9a-f-]{36}$/.test(userId)) throw new Error('unexpected session values');
  const child = execFile('bash', [dbScript, 'psql'], { timeout: 20_000 });
  child.stdin!.end(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES (decode('${hashHex}', 'hex'), '${userId}');\n`);
  await new Promise<void>((resolve, reject) => child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`psql exited ${code}`)))));
}

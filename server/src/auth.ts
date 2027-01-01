import { createHash, randomBytes, randomInt } from 'node:crypto';

import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { tx } from './db.ts';

export type AuthEnv = { Variables: { userId: string } };

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const emailSchema = z.string().trim().toLowerCase().email().max(254);

export const authRoutes = new Hono();

// USRA_DEMO_CODES=1 (the public web demo): the code for the fictional demo accounts comes back
// in the reply and shows on screen, so a visitor can try Usra without the server's logs. Never for
// any other address, so a real account's code is still only sent to its owner.
const DEMO_EMAILS = new Set(['sara@usra-demo.test', 'mama@usra-demo.test', 'operator@usra-demo.test']);
const showsDemoCode = (email: string) => process.env.USRA_DEMO_CODES === '1' && DEMO_EMAILS.has(email);

/** Step 1: send a 6-digit code. On the Mac it is printed in the server log. */
authRoutes.post('/start', async (c) => {
  const parsed = z.object({ email: emailSchema }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new HTTPException(400, { message: 'Enter a valid email address.' });
  const { email } = parsed.data;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  // Visitors share the demo accounts, so those have no limit of 5 codes an hour (db/migrations/0012).
  const start = showsDemoCode(email) ? 'auth_start_demo_login' : 'auth_start_email_login';
  await tx(null, (db) => db.query(`SELECT usra.${start}($1, $2)`, [email, sha256(code)]));
  // TODO(cloud): send by email instead. Never log codes outside local development.
  console.log(`\n  Sign-in code for ${email}: ${code}\n`);
  return c.json(showsDemoCode(email) ? { sent: true, demoCode: code } : { sent: true });
});

/** Step 2: check the code; returns a session token (only its hash is stored). */
authRoutes.post('/finish', async (c) => {
  const parsed = z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new HTTPException(400, { message: 'Enter the 6-digit code.' });
  const token = randomBytes(32).toString('base64url');
  const finish = showsDemoCode(parsed.data.email) ? 'auth_finish_demo_login' : 'auth_finish_email_login';
  const row = await tx(null, async (db) => {
    const r = await db.query<{ user_id: string; is_new: boolean }>(
      `SELECT user_id, is_new FROM usra.${finish}($1, $2, $3)`,
      [parsed.data.email, sha256(parsed.data.code), sha256(token)],
    );
    return r.rows[0];
  });
  if (!row) throw new HTTPException(401, { message: 'That code is wrong or has expired.' });
  return c.json({ token, userId: row.user_id, isNew: row.is_new });
});

export const requireUser = createMiddleware<AuthEnv>(async (c, next) => {
  const token = c.req.header('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) throw new HTTPException(401, { message: 'Please sign in.' });
  const userId = await tx(null, async (db) => {
    const r = await db.query<{ id: string | null }>('SELECT usra.auth_session_user($1) AS id', [sha256(token)]);
    return r.rows[0]?.id ?? null;
  });
  if (!userId) throw new HTTPException(401, { message: 'Please sign in again.' });
  c.set('userId', userId);
  await next();
});

export const signOutRoute = new Hono<AuthEnv>().post('/', async (c) => {
  const token = c.req.header('authorization')!.slice(7);
  await tx(null, (db) => db.query('SELECT usra.auth_end_session($1)', [sha256(token)]));
  return c.json({ signedOut: true });
});

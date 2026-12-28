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

/** Step 1: send a 6-digit code. On the Mac it is printed in the server log. */
authRoutes.post('/start', async (c) => {
  const parsed = z.object({ email: emailSchema }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new HTTPException(400, { message: 'Enter a valid email address.' });
  const { email } = parsed.data;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await tx(null, (db) => db.query('SELECT usra.auth_start_email_login($1, $2)', [email, sha256(code)]));
  // TODO(cloud): send by email instead. Never log codes outside local development.
  console.log(`\n  Sign-in code for ${email}: ${code}\n`);
  return c.json({ sent: true });
});

/** Step 2: check the code; returns a session token (only its hash is stored). */
authRoutes.post('/finish', async (c) => {
  const parsed = z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new HTTPException(400, { message: 'Enter the 6-digit code.' });
  const token = randomBytes(32).toString('base64url');
  const row = await tx(null, async (db) => {
    const r = await db.query<{ user_id: string; is_new: boolean }>(
      'SELECT user_id, is_new FROM usra.auth_finish_email_login($1, $2, $3)',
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

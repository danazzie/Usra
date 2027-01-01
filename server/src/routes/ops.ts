// OP1, OP2: a person at Usra helps with a task the family handed over. Everything goes through the usra.ops_* functions
// (db/migrations/0014): an operator has no access of their own to any family, can only suggest, and never approves.
import { Hono } from 'hono';
import { z } from 'zod';

import type { AuthEnv } from '../auth.ts';
import { asUser } from '../db.ts';
import { bad, notFound } from '../errors.ts';

export const opsRoutes = new Hono<AuthEnv>();
const uuid = z.uuid();
opsRoutes.use('*', async (c, next) => {
  const ok = await asUser(c.get('userId'), async (db) => (await db.query(`SELECT usra.is_operator() AS ok`)).rows[0].ok);
  if (!ok) throw notFound();
  await next();
});
const idOf = (raw: string) => { if (!uuid.safeParse(raw).success) throw notFound(); return raw; };

opsRoutes.get('/', async (c) => c.json({
  items: (await asUser(c.get('userId'), (db) => db.query(`SELECT id, title, person_name AS "personName", note, asked_at AS "askedAt", mine, claimed FROM usra.ops_queue()`))).rows,
}));
opsRoutes.post('/:id/claim', async (c) => {
  const id = idOf(c.req.param('id'));
  const ok = await asUser(c.get('userId'), async (db) => (await db.query(`SELECT usra.ops_claim($1) AS ok`, [id])).rows[0].ok);
  if (!ok) throw bad('Someone else has taken this, or the family took it back.');
  return c.json({ ok: true });
});
opsRoutes.get('/:id', async (c) => {
  const id = idOf(c.req.param('id'));
  return c.json(await asUser(c.get('userId'), async (db) => (await db.query(`SELECT usra.ops_open($1) AS t`, [id])).rows[0].t));
});
/** More than the request discloses: a reason the family can read, for 15 minutes. */
opsRoutes.post('/:id/details', async (c) => {
  const id = idOf(c.req.param('id'));
  const parsed = z.object({ reason: z.string().trim().min(10).max(300) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Write why you need it, in at least 10 letters. The family sees this.');
  await asUser(c.get('userId'), (db) => db.query(`SELECT usra.ops_break_glass($1, $2)`, [id, parsed.data.reason]));
  return c.json({ ok: true });
});
opsRoutes.post('/:id/suggest', async (c) => {
  const id = idOf(c.req.param('id'));
  const parsed = z.object({ slotId: uuid }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Choose a time.');
  const made = await asUser(c.get('userId'), async (db) => (await db.query(`SELECT usra.ops_propose($1, $2) AS id`, [id, parsed.data.slotId])).rows[0].id);
  if (!made) throw bad('That time has gone, or the family has already moved on. Look again.');
  return c.json({ ok: true });
});
opsRoutes.post('/:id/reply', async (c) => {
  const id = idOf(c.req.param('id'));
  const parsed = z.object({ text: z.string().trim().min(2).max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Write a short message.');
  await asUser(c.get('userId'), (db) => db.query(`SELECT usra.ops_reply($1, $2)`, [id, parsed.data.text]));
  return c.json({ ok: true });
});

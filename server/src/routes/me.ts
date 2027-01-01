import { Hono } from 'hono';

import type { AuthEnv } from '../auth.ts';
import { asUser } from '../db.ts';
import { listPeople } from '../people.ts';

export const meRoutes = new Hono<AuthEnv>();

meRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const account = (await db.query('SELECT id, email, display_name FROM usra.my_account()')).rows[0];
    const households = (await db.query(
      `SELECT h.id, h.name, h.plan, h.country_code, h.timezone, m.role
       FROM usra.households h JOIN usra.household_members m ON m.household_id = h.id AND m.user_id = $1
       ORDER BY m.created_at`, [userId])).rows;
    const people = await listPeople(db, userId);
    const operator = (await db.query(`SELECT usra.is_operator() AS ok`)).rows[0].ok as boolean;
    return {
      user: { id: account.id, email: account.email, name: account.display_name },
      household: households[0] ?? null,
      operator,
      people,
    };
  }));
});

/** First sign-in: your name, and a plan of your own. */
meRoutes.post('/setup', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json<{ name?: string }>().catch(() => ({} as { name?: string }));
  const name = (body.name ?? '').trim().slice(0, 100);
  if (!name) return c.json({ message: 'Tell us your name.' }, 400);
  await asUser(userId, async (db) => {
    await db.query('UPDATE usra.users SET display_name = $1 WHERE id = $2', [name, userId]);
    const has = await db.query('SELECT 1 FROM usra.household_members WHERE user_id = $1', [userId]);
    if (!has.rowCount) await db.query("SELECT usra.create_household($1, 'QA', $1)", [name]);
  });
  return c.json({ ok: true });
});

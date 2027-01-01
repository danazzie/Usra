// HR4: a medicine typed in by hand. With a count ("30 tablets, one a day") it is tracked as a supply,
// so Usra can say when it runs out (MS2) or expires (MS3). Without one it is only part of the record.
// Directions are kept as the person copies them from the label; Usra never suggests any.
import { Hono } from 'hono';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { draftOrder } from '../agents/actions.ts';
import { draftRepeat } from '../agents/repeat.ts';
import { asAgent, asUser } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { can } from '../people.ts';
import { personOr404 } from './person.ts';
import { localDate } from './week.ts';

export const medicineRoutes = new Hono<AuthEnv>();

const Medicine = z.object({
  name: z.string().trim().min(1).max(200),
  directions: z.string().trim().max(1000).optional(),
  quantity: z.number().positive().max(10_000).optional(),
  perDay: z.number().positive().max(100).optional(),
  expiresOn: z.iso.date().optional(),
}).refine((m) => m.quantity !== undefined || (m.perDay === undefined && m.expiresOn === undefined));

medicineRoutes.post('/:id/medicines', async (c) => {
  const userId = c.get('userId');
  const parsed = Medicine.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Give the medicine’s name. To be reminded, also say how many there are.');
  const m = parsed.data;
  const result = await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const at = { householdId: person.householdId, userId, personId: person.id };
    if (m.quantity === undefined) {
      const row = (await db.query(
        `INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id)
         VALUES ($1, $2, 'medication', $3, 'self_entered', $4) RETURNING id`,
        [person.householdId, person.id, { label: m.name, ...(m.directions ? { details: m.directions } : {}) }, userId])).rows[0];
      await logged(db, { ...at, action: 'supply.added', type: 'passport_fact', id: row.id });
      return { id: row.id as string, tracked: false };
    }
    const row = (await db.query(
      `INSERT INTO usra.supplies (household_id, person_id, kind, name, directions_as_written, unit, quantity, use_per_day, last_filled, expires_on, created_by_user_id)
       VALUES ($1, $2, 'medicine', $3, $4, 'doses', $5, $6, $7, $8, $9) RETURNING id`,
      [person.householdId, person.id, m.name, m.directions || null, m.quantity, m.perDay ?? null, localDate(new Date(), 'Asia/Qatar'), m.expiresOn ?? null, userId])).rows[0];
    await logged(db, { ...at, action: 'supply.added', type: 'supply', id: row.id });
    return { id: row.id as string, tracked: true };
  });
  return c.json(result, 201);
});

/** A new pack: counted from today, the same size as the last unless the person says otherwise. Or stop tracking it. */
medicineRoutes.patch('/:id/supplies/:supplyId', async (c) => {
  const userId = c.get('userId');
  const supplyId = c.req.param('supplyId');
  const parsed = z.union([
    z.object({ refilled: z.literal(true), quantity: z.number().positive().max(10_000).optional(), expiresOn: z.iso.date().nullable().optional() }),
    z.object({ stop: z.literal(true) }),
  ]).safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(supplyId).success) throw notFound();
  if (!parsed.success) throw bad('Check the number and the date.');
  const change = parsed.data;
  await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const r = 'stop' in change
      ? await db.query(`UPDATE usra.supplies SET status = 'stopped' WHERE id = $1 AND person_id = $2 AND status <> 'stopped'`, [supplyId, person.id])
      // The old pack's expiry date says nothing about the new one, so it goes unless a new one is given.
      : await db.query(
        `UPDATE usra.supplies SET last_filled = $3, quantity = coalesce($4, quantity), expires_on = $5, status = 'active' WHERE id = $1 AND person_id = $2 AND status <> 'stopped'`,
        [supplyId, person.id, localDate(new Date(), 'Asia/Qatar'), change.quantity ?? null, change.expiresOn ?? null]);
    if (!r.rowCount) throw notFound();
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'stop' in change ? 'supply.stopped' : 'supply.refilled', type: 'supply', id: supplyId });
  });
  return c.json({ ok: true });
});

/** MS4: Usra prepares the same order as last time and asks. Nothing is ordered until someone approves it. */
medicineRoutes.post('/:id/supplies/:supplyId/reorder', async (c) => {
  const userId = c.get('userId');
  const supplyId = c.req.param('supplyId');
  if (!z.uuid().safeParse(supplyId).success) throw notFound();
  const made = await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'request_actions')) throw bad(`You can’t ask Usra to order for ${person.name}.`);
    // Locked, so two taps at once make one order.
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('usra.reorder:' || $1, 0))`, [supplyId]);
    const supply = (await db.query(
      `SELECT id, name, quantity, unit, kind FROM usra.supplies WHERE id = $1 AND person_id = $2 AND status = 'active'`, [supplyId, person.id])).rows[0];
    if (!supply) throw notFound();
    if (supply.kind !== 'medicine') throw bad('Usra can only reorder medicines for now.');
    const open = (await db.query(`SELECT id FROM usra.tasks WHERE supply_id = $1 AND kind = 'order' AND status IN ('open', 'waiting')`, [supplyId])).rows[0];
    if (open) return { taskId: open.id as string, task: null };
    const coming = (await db.query(`SELECT 1 FROM usra.deliveries WHERE supply_id = $1 AND delivered_at IS NULL AND window_end > now()`, [supplyId])).rowCount;
    if (coming) throw bad(`${supply.name} is already on its way. Look under Usra to see when it comes.`);
    const task = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, supply_id, created_by_user_id)
       VALUES ($1, $2, 'order', $3, $4, 'pharmacy', $5, $6) RETURNING id, household_id, person_id`,
      [person.householdId, person.id, `${supply.name} for ${person.name}`.slice(0, 200), supply.name, supplyId, userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'task.started', type: 'task', id: task.id });
    return { taskId: task.id as string, task, supply, person: { name: person.name, home: person.relation === 'shared' ? `${person.name}’s home` : 'Home' } };
  });
  if (made.task) await asAgent(userId, (db) => draftOrder(db, made.task, made.supply, made.person!));
  return c.json({ id: made.taskId }, 201);
});

/** AP8: order it again by itself, inside a price limit. Set up once, with one approval. */
medicineRoutes.post('/:id/supplies/:supplyId/repeat', async (c) => {
  const userId = c.get('userId'), supplyId = c.req.param('supplyId');
  const parsed = z.object({ limit: z.number().positive().max(5000).multipleOf(0.01) }).safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(supplyId).success) throw notFound();
  if (!parsed.success) throw bad('Write the highest price you agree to, in QAR.');
  const made = await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'request_actions')) throw bad(`You can’t ask Usra to order for ${person.name}.`);
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('usra.reorder:' || $1, 0))`, [supplyId]);
    const supply = (await db.query(
      `SELECT id, name, quantity, unit, kind, use_per_day FROM usra.supplies WHERE id = $1 AND person_id = $2 AND status = 'active'`, [supplyId, person.id])).rows[0];
    if (!supply) throw notFound();
    if (supply.kind !== 'medicine' || !supply.use_per_day) throw bad('Usra needs to know how many are taken a day to order this by itself.');
    if ((await db.query(`SELECT 1 FROM usra.standing_orders WHERE supply_id = $1 AND stopped_at IS NULL`, [supplyId])).rowCount) throw bad('This already repeats. Stop it first to change the limit.');
    // Asked again before answering: the new limit replaces the old request.
    const old = (await db.query(`UPDATE usra.tasks SET status = 'stopped', updated_at = now() WHERE supply_id = $1 AND kind = 'repeat' AND status = 'open' RETURNING id`, [supplyId])).rows[0];
    if (old) await db.query(`UPDATE usra.actions SET state = 'stopped' WHERE task_id = $1 AND state = 'awaiting_approval'`, [old.id]);
    const task = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, supply_id, created_by_user_id) VALUES ($1, $2, 'repeat', $3, $4, 'pharmacy', $5, $6) RETURNING id, household_id, person_id`,
      [person.householdId, person.id, `Repeat order: ${supply.name} for ${person.name}`.slice(0, 200), supply.name, supplyId, userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'task.started', type: 'task', id: task.id });
    return { task, supply, person: { name: person.name, home: person.relation === 'shared' ? `${person.name}’s home` : 'Home' } };
  });
  await asAgent(userId, (db) => draftRepeat(db, made.task, made.supply, made.person, parsed.data.limit));
  return c.json({ id: made.task.id as string }, 201);
});
medicineRoutes.delete('/:id/supplies/:supplyId/repeat', async (c) => {
  const userId = c.get('userId'), supplyId = c.req.param('supplyId');
  if (!z.uuid().safeParse(supplyId).success) throw notFound();
  await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'request_actions')) throw notFound();
    const r = await db.query(`UPDATE usra.standing_orders SET stopped_at = now() WHERE supply_id = $1 AND person_id = $2 AND stopped_at IS NULL`, [supplyId, person.id]);
    if (!r.rowCount) throw notFound();
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'repeat.stopped', type: 'supply', id: supplyId });
  });
  return c.json({ ok: true });
});

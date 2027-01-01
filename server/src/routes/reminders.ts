// RM2, MS2, MS3, IC2: what is coming up that is easy to miss, shown in the app. What is due is worked
// out from the record each time (plain dates, no model). A row is saved only when someone answers.
//   "Got it"                        acknowledged: not shown again for that date
//   "Remind me closer to the time"  comes back later, once
import { Hono } from 'hono';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { addDays } from '../dates.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { orderStates } from '../orders.ts';
import { can, listPeople } from '../people.ts';
import { localDate, localTime } from './week.ts';

export const reminderRoutes = new Hono<AuthEnv>();
const TZ = 'Asia/Qatar';

type Kind = 'appointment' | 'refill' | 'expiry' | 'renewal';
/** Days before the date: when it first shows, when "closer to the time" is, and how long it stays after. */
const timing: Record<Kind, { first: number; closer: number; after: number }> = {
  appointment: { first: 3, closer: 1, after: -1 },     // not on the day itself: Today already lists it
  refill: { first: 7, closer: 2, after: 14 },
  expiry: { first: 30, closer: 7, after: 30 },
  renewal: { first: 30, closer: 7, after: 7 },
};
const source: Record<Kind, 'timeline_event_id' | 'supply_id' | 'coverage_id'> = {
  appointment: 'timeline_event_id', refill: 'supply_id', expiry: 'supply_id', renewal: 'coverage_id',
};

export type Reminder = {
  kind: Kind; sourceId: string; personId: string; title: string; dueOn: string; time: string | null;
  /** When "closer to the time" would be; null when it is already that close. */
  laterOn: string | null;
  /** MS4: Usra can prepare an order for it. */
  canOrder?: boolean;
};
type Found = Reminder & { householdId: string; rowId: string | null };

/** "Closer to the time", or tomorrow when that has passed. Null once there is no day left before it. */
function later(kind: Kind, dueOn: string, today: string) {
  const day = [addDays(dueOn, -timing[kind].closer), addDays(today, 1)].sort().at(-1)!;
  if (kind === 'appointment') return day < dueOn ? day : null;
  return day <= addDays(dueOn, timing[kind].after) ? day : null;
}

async function dueNow(db: Db, userId: string, today: string): Promise<Found[]> {
  const people = (await listPeople(db, userId)).filter((p) => can(p, 'manage_timeline')).map((p) => p.id);
  if (!people.length) return [];
  const from = (k: Kind) => addDays(today, -timing[k].after), to = (k: Kind) => addDays(today, timing[k].first);
  const { rows } = await db.query(
    `WITH due AS (
       SELECT 'appointment' AS kind, e.id, e.household_id, e.person_id, e.title, (e.starts_at AT TIME ZONE $2)::date AS due_on, e.starts_at, e.all_day
         FROM usra.timeline_events e
        WHERE e.status = 'scheduled' AND e.recurrence_rule IS NULL AND e.kind IN ('appointment', 'follow_up')
          AND (e.starts_at AT TIME ZONE $2)::date BETWEEN $3 AND $4
       UNION ALL
       SELECT 'refill', s.id, s.household_id, s.person_id, s.name, s.runs_out_on, NULL, true
         FROM usra.supplies s WHERE s.status = 'active' AND s.runs_out_on BETWEEN $5 AND $6
       UNION ALL
       SELECT 'expiry', s.id, s.household_id, s.person_id, s.name, s.expires_on, NULL, true
         FROM usra.supplies s WHERE s.status = 'active' AND s.expires_on BETWEEN $7 AND $8
       UNION ALL
       SELECT 'renewal', v.id, v.household_id, v.person_id, v.insurer_name, v.valid_until, NULL, true
         FROM usra.coverages v WHERE v.status = 'active' AND v.valid_until BETWEEN $9 AND $10
     )
     SELECT d.*, r.id AS row_id FROM due d
     LEFT JOIN usra.reminders r ON r.person_id = d.person_id AND r.kind = d.kind AND r.due_on = d.due_on
                               AND coalesce(r.timeline_event_id, r.supply_id, r.coverage_id) = d.id
     WHERE d.person_id = ANY ($1) AND (r.id IS NULL OR (r.status IN ('scheduled', 'sent') AND r.remind_at <= now()))
     ORDER BY d.due_on, d.title`,
    [people, TZ, from('appointment'), to('appointment'), from('refill'), to('refill'), from('expiry'), to('expiry'), from('renewal'), to('renewal')]);
  return rows.map((r) => ({
    kind: r.kind, sourceId: r.id, personId: r.person_id, title: r.title, dueOn: r.due_on,
    time: r.starts_at && !r.all_day ? localTime(r.starts_at, TZ) : null,
    laterOn: later(r.kind, r.due_on, today), householdId: r.household_id, rowId: r.row_id,
  }));
}

reminderRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const found = await asUser(userId, async (db) => {
    const items = await dueNow(db, userId, localDate(new Date(), TZ));
    const ids = items.filter((i) => i.kind === 'refill' || i.kind === 'expiry').map((i) => i.sourceId);
    const medicines = new Set((await db.query(`SELECT id FROM usra.supplies WHERE id = ANY($1) AND kind = 'medicine'`, [ids])).rows.map((r) => r.id));
    const orders = await orderStates(db, ids);
    const people = await listPeople(db, userId);
    return items.map((i) => ({ ...i, canOrder: medicines.has(i.sourceId) && !orders.get(i.sourceId)?.comingAt && can(people.find((p) => p.id === i.personId), 'request_actions') }));
  });
  return c.json({ items: found.map(({ householdId: _h, rowId: _r, ...item }): Reminder => item) });
});

reminderRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({
    kind: z.enum(['appointment', 'refill', 'expiry', 'renewal']), sourceId: z.uuid(), dueOn: z.iso.date(), answer: z.enum(['got_it', 'later']),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Something is missing. Try again.');
  const a = parsed.data;
  await asUser(userId, async (db) => {
    const item = (await dueNow(db, userId, localDate(new Date(), TZ))).find((r) => r.kind === a.kind && r.sourceId === a.sourceId && r.dueOn === a.dueOn);
    if (!item) throw notFound();
    if (a.answer === 'later' && !item.laterOn) throw bad('It’s too close to put off again.');
    const at = a.answer === 'later' ? `${item.laterOn}T09:00:00+03:00` : new Date();
    let id = item.rowId;
    if (!id) {
      id = (await db.query(
        `INSERT INTO usra.reminders (household_id, person_id, kind, ${source[item.kind]}, due_on, remind_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [item.householdId, item.personId, item.kind, item.sourceId, item.dueOn, at])).rows[0].id as string;
    } else if (a.answer === 'later') {
      await db.query(`UPDATE usra.reminders SET status = 'scheduled', remind_at = $2 WHERE id = $1`, [id, at]);
    }
    if (a.answer === 'got_it') await db.query(`UPDATE usra.reminders SET status = 'acknowledged' WHERE id = $1`, [id]);
    await logged(db, { householdId: item.householdId, userId, personId: item.personId, action: `reminder.${a.answer}`, type: 'reminder', id });
  });
  return c.json({ ok: true });
});

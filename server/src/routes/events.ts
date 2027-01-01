import { Hono } from 'hono';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { can, listPeople } from '../people.ts';
import { visitExtras } from './visits.ts';
import { localDate, localTime } from './week.ts';

export const eventRoutes = new Hono<AuthEnv>();

eventRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!z.uuid().safeParse(id).success) throw notFound();
  return c.json(await asUser(userId, async (db) => {
    const e = (await db.query(
      `SELECT e.*, i.inbox_item_id, ii.title AS document_title
       FROM usra.timeline_events e
       LEFT JOIN usra.extracted_items i ON i.id = e.source_extracted_item_id
       LEFT JOIN usra.inbox_items ii ON ii.id = i.inbox_item_id
       WHERE e.id = $1`, [id])).rows[0];
    if (!e) throw notFound();
    const person = (await listPeople(db, userId)).find((p) => p.id === e.person_id);
    const tz = e.timezone ?? 'Asia/Qatar';
    return {
      id: e.id, personId: e.person_id, kind: e.kind, title: e.title, notes: e.notes, place: e.location,
      date: localDate(e.starts_at, tz), time: e.all_day ? null : localTime(e.starts_at, tz),
      endTime: e.ends_at && !e.all_day ? localTime(e.ends_at, tz) : null,
      repeats: e.recurrence_rule, status: e.status,
      source: e.inbox_item_id ? { documentId: e.inbox_item_id, title: e.document_title } : null,
      canEdit: can(person, 'manage_timeline'),
      ...await visitExtras(db, e, person),
    };
  }));
});

const Entry = z.object({
  title: z.string().trim().min(1).max(200),
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  place: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(2000).optional(),
});
const entryHelp = 'Give a name, a date like 2027-01-06 and, if you know it, a time like 15:30.';

async function timezoneOf(db: Db, householdId: string) {
  return (await db.query(`SELECT timezone FROM usra.households WHERE id = $1`, [householdId])).rows[0]?.timezone ?? 'Asia/Qatar';
}

/** TD5: add something to the calendar by hand, with no letter behind it. */
eventRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const parsed = Entry.extend({ personId: z.uuid() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad(entryHelp);
  const e = parsed.data;
  const id = await asUser(userId, async (db) => {
    const person = (await listPeople(db, userId)).find((p) => p.id === e.personId);
    if (!person || !can(person, 'manage_timeline')) throw bad('You can’t add to that person’s calendar.');
    const row = (await db.query(
      `INSERT INTO usra.timeline_events (household_id, person_id, kind, title, notes, location, starts_at, all_day, timezone, created_by_user_id)
       VALUES ($1, $2, 'appointment', $3, $4, $5, ($6::date + coalesce($7::time, '09:00'::time)) AT TIME ZONE $8, $7::time IS NULL, $8, $9) RETURNING id`,
      [person.householdId, person.id, e.title, e.notes || null, e.place || null, e.date, e.time, await timezoneOf(db, person.householdId), userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'timeline.added', type: 'timeline_event', id: row.id });
    return row.id as string;
  });
  return c.json({ id }, 201);
});

/** TD5: change it. Only the family's calendar changes: nobody at the clinic is told. */
eventRoutes.put('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const parsed = Entry.safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success) throw notFound();
  if (!parsed.success) throw bad(entryHelp);
  const e = parsed.data;
  await asUser(userId, async (db) => {
    const now = (await db.query(`SELECT household_id, person_id, recurrence_rule, status, timezone FROM usra.timeline_events WHERE id = $1`, [id])).rows[0];
    if (!now) throw notFound();
    if (now.recurrence_rule) throw bad('This one repeats, so it can’t be changed here yet.');
    if (now.status !== 'scheduled') throw bad('Only something still planned can be changed.');
    // It keeps its length when it moves. An entry with no time has no end.
    const r = await db.query(
      `UPDATE usra.timeline_events t SET title = $2, notes = $3, location = $4, all_day = $6::time IS NULL, starts_at = n.at,
              ends_at = CASE WHEN $6::time IS NULL OR t.all_day THEN NULL ELSE n.at + (t.ends_at - t.starts_at) END,
              next_occurrence_at = CASE WHEN t.next_occurrence_at IS NULL THEN NULL ELSE n.at END
       FROM (SELECT ($5::date + coalesce($6::time, '09:00'::time)) AT TIME ZONE $7 AS at) n WHERE t.id = $1`,
      [id, e.title, e.notes || null, e.place || null, e.date, e.time, now.timezone]);
    if (!r.rowCount) throw notFound();
    await logged(db, { householdId: now.household_id, userId, personId: now.person_id, action: 'timeline.changed', type: 'timeline_event', id });
  });
  return c.json({ ok: true });
});

/** Mark done or cancel. Cancelled items leave the calendar but stay in the history. */
eventRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ status: z.enum(['scheduled', 'done', 'cancelled']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Unknown change.');
  await asUser(userId, async (db) => {
    const r = await db.query(
      `UPDATE usra.timeline_events SET status = $2 WHERE id = $1 RETURNING household_id, person_id`, [c.req.param('id'), parsed.data.status]);
    if (!r.rowCount) throw notFound();
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
       VALUES ($1, 'user', $2, $3, $4, 'timeline_event', $5)`,
      [r.rows[0].household_id, userId, r.rows[0].person_id, `timeline.${parsed.data.status}`, c.req.param('id')]);
  });
  return c.json({ ok: true });
});

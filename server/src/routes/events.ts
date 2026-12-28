import { Hono } from 'hono';
import { z } from 'zod';

import type { AuthEnv } from '../auth.ts';
import { asUser } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { can, listPeople } from '../people.ts';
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
    };
  }));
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

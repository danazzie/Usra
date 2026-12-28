import { Hono } from 'hono';
import { z } from 'zod';

import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { bad } from '../errors.ts';

export type CalendarItem = {
  id: string;
  /** Same id for every occurrence of a series. */
  eventId: string;
  personId: string;
  kind: string;
  title: string;
  place: string | null;
  notes: string | null;
  /** In the household's time zone. */
  date: string;
  time: string | null;
  endTime: string | null;
  status: 'scheduled' | 'done' | 'cancelled';
  past: boolean;
  repeats: boolean;
  fromDocument: boolean;
};

/** Calendar items for the people the user can see, from..to inclusive (local dates). */
export async function calendar(db: Db, userId: string, from: string, to: string): Promise<CalendarItem[]> {
  const tz = (await db.query<{ timezone: string }>(
    `SELECT h.timezone FROM usra.households h JOIN usra.household_members m ON m.household_id = h.id
     WHERE m.user_id = $1 ORDER BY m.created_at LIMIT 1`, [userId])).rows[0]?.timezone ?? 'Asia/Qatar';
  await db.query("SELECT set_config('TimeZone', $1, true)", [tz]);
  const { rows } = await db.query(
    `WITH range AS (SELECT $1::date::timestamptz AS lo, ($2::date + 1)::timestamptz AS hi)
     SELECT e.id, e.person_id, e.kind, e.title, e.location, e.notes, e.status, e.all_day,
            e.recurrence_rule IS NOT NULL AS repeats, e.source_extracted_item_id IS NOT NULL AS from_document,
            o.at, o.at + coalesce(e.ends_at - e.starts_at, interval '0') AS ends
     FROM usra.timeline_events e, range
     CROSS JOIN LATERAL (
       SELECT g AS at FROM generate_series(
         e.starts_at, range.hi,
         (coalesce((regexp_match(e.recurrence_rule, 'INTERVAL=(\\d+)'))[1], '1') || ' ' ||
          CASE (regexp_match(e.recurrence_rule, '^FREQ=([A-Z]+)'))[1]
            WHEN 'DAILY' THEN 'day' WHEN 'WEEKLY' THEN 'week' WHEN 'MONTHLY' THEN 'month' ELSE 'year' END)::interval) g
       WHERE e.recurrence_rule IS NOT NULL
       UNION ALL SELECT e.starts_at WHERE e.recurrence_rule IS NULL
     ) o
     WHERE o.at >= range.lo AND o.at < range.hi AND e.status <> 'cancelled'
     ORDER BY o.at, e.title`,
    [from, to],
  );
  const now = Date.now();
  return rows.map((r) => {
    const at = new Date(r.at), ends = new Date(r.ends);
    return {
      id: `${r.id}:${at.toISOString()}`, eventId: r.id, personId: r.person_id, kind: r.kind, title: r.title,
      place: r.location, notes: r.notes,
      date: localDate(at, tz), time: r.all_day ? null : localTime(at, tz),
      endTime: r.all_day || ends.getTime() === at.getTime() ? null : localTime(ends, tz),
      status: r.status, past: ends.getTime() < now, repeats: r.repeats, fromDocument: r.from_document,
    };
  });
}

export const localDate = (d: Date | string, tz: string) =>
  typeof d === 'string' ? d.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const localTime = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

export const weekRoutes = new Hono<AuthEnv>();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

weekRoutes.get('/', async (c) => {
  const from = day.safeParse(c.req.query('from')), to = day.safeParse(c.req.query('to'));
  if (!from.success || !to.success) throw bad('from and to are dates (YYYY-MM-DD).');
  const userId = c.get('userId');
  return c.json({ items: await asUser(userId, (db) => calendar(db, userId, from.data, to.data)) });
});

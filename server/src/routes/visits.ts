// Around one visit: what to bring (BK6), questions for the doctor, a pass for whoever takes the person
// there, changing or cancelling what Usra booked (BK5), and what to arrange afterwards. Also who has
// handled what for someone two people help (PR5).
import { randomBytes } from 'node:crypto';

import { Hono } from 'hono';
import { z } from 'zod';

import { bookingBehind, draftBookingChange } from '../agents/actions.ts';
import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { addDays } from '../dates.ts';
import { asAgent, asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { can, listPeople, type Person } from '../people.ts';
import { personOr404 } from './person.ts';
import { tokenHash } from './sharing.ts';
import { latestActions, requestBooking, summary } from './tasks.ts';
import { localDate } from './week.ts';

export const visitRoutes = new Hono<AuthEnv>();
export const followUpRoutes = new Hono<AuthEnv>();
export const handledRoutes = new Hono<AuthEnv>();

type Event = Record<string, any>;
const uuid = z.uuid();
const TZ = 'Asia/Qatar';

// ---------- BK6: what to bring ----------
export type Bring = { text: string; from: string; documentId: string | null };
const plain = new Set(['appointment', 'visit', 'review', 'clinic', 'check', 'check-up', 'checkup', 'follow-up', 'followup', 'with', 'next', 'annual', 'routine', 'session', 'doctor', 'family', 'health', 'centre']);
const words = (s: string) => s.toLowerCase().split(/[^\p{L}-]+/u).filter((w) => w.length > 3 && !plain.has(w));

/** In the clinic's own words: from the letter behind this visit, a letter that names it, or the clinic's reply to Usra. */
async function bringFor(db: Db, e: Event, booking: { clinic: string; bring: string[] } | null): Promise<Bring[]> {
  const found = (await db.query(
    `SELECT x.inbox_item_id, x.payload->>'label' AS label, x.payload->>'details' AS details, x.source_quote, coalesce(i.title, i.original_filename, 'a document') AS title,
            x.inbox_item_id = (SELECT s.inbox_item_id FROM usra.extracted_items s WHERE s.id = $2) AS same_letter
     FROM usra.extracted_items x JOIN usra.inbox_items i ON i.id = x.inbox_item_id AND i.status = 'filed'
     WHERE x.person_id = $1 AND x.kind = 'instruction' AND x.review_status = 'approved'
       AND concat_ws(' ', x.payload->>'label', x.payload->>'details', x.source_quote) ~* '\\m(bring|arrive|fasting)\\M'
     ORDER BY x.created_at`, [e.person_id, e.source_extracted_item_id])).rows;
  const about = words(e.title);
  const fits = (r: Event) => r.same_letter || (!e.source_extracted_item_id && words(`${r.label} ${r.source_quote}`).some((w) => about.includes(w)));
  return [
    ...found.filter(fits).map((r) => ({ text: r.details || r.source_quote || r.label, from: r.title as string, documentId: r.inbox_item_id as string })),
    ...(booking?.bring ?? []).map((text) => ({ text, from: `${booking!.clinic.replace(' (demo)', '')}’s reply`, documentId: null })),
  ];
}

const ends = (e: Event) => new Date((e.ends_at ?? new Date(e.starts_at.getTime() + (e.all_day ? 15 : 1) * 3600_000)).getTime());

/** Added to GET /events/:id. */
export async function visitExtras(db: Db, e: Event, person: Person | undefined) {
  const booking = await bookingBehind(db, e.id);
  const manage = can(person, 'manage_timeline');
  const upcoming = e.status === 'scheduled' && (!!e.recurrence_rule || ends(e) > new Date());
  const open = (await db.query(
    `SELECT id, kind FROM usra.tasks WHERE source_event_id = $1 AND kind IN ('change', 'cancel') AND status IN ('open', 'waiting') ORDER BY created_at DESC LIMIT 1`, [e.id])).rows[0] ?? null;
  return {
    past: !e.recurrence_rule && ends(e) <= new Date(),
    booking: booking && {
      clinic: booking.clinic.replace(' (demo)', ''), reference: booking.reference, openTask: open && { id: open.id, kind: open.kind },
      // A repeating booking, or a clinic Usra only reaches by phone, has no other times to offer here.
      canCancel: upcoming && !e.recurrence_rule && can(person, 'request_actions'),
      canMove: upcoming && !e.recurrence_rule && booking.channel === 'online_booking' && can(person, 'request_actions'),
    },
    bring: upcoming ? await bringFor(db, e, booking) : [],
    questions: manage ? (await db.query(
      `SELECT id, question AS text, asked_at IS NOT NULL AS asked FROM usra.visit_questions WHERE timeline_event_id = $1 ORDER BY created_at`, [e.id])).rows : [],
    canPass: manage && upcoming && !e.recurrence_rule,
    passes: manage ? (await db.query(
      `SELECT h.id, h.helper_label AS helper, h.bring, h.note,
              (SELECT max(a.occurred_at) FROM usra.audit_events a WHERE a.action = 'pass.opened' AND a.person_id = h.person_id AND a.object_id = h.id::text) AS "lastOpened"
       FROM usra.helper_passes h WHERE h.timeline_event_id = $1 AND h.revoked_at IS NULL ORDER BY h.created_at DESC`, [e.id])).rows : [],
  };
}

/** The visit, if this user may change the person's calendar. */
async function visitFor(db: Db, userId: string, id: string, scope = 'manage_timeline') {
  if (!uuid.safeParse(id).success) throw notFound();
  const e = (await db.query(`SELECT * FROM usra.timeline_events WHERE id = $1`, [id])).rows[0] as Event | undefined;
  if (!e) throw notFound();
  const person = (await listPeople(db, userId)).find((p) => p.id === e.person_id);
  if (!person || !can(person, scope)) throw notFound();
  return { e, person };
}

// ---------- Questions for the doctor ----------
visitRoutes.post('/:id/questions', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ text: z.string().trim().min(1).max(300) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Write the question, up to 300 characters.');
  const id = await asUser(userId, async (db) => {
    const { e, person } = await visitFor(db, userId, c.req.param('id'));
    const n = (await db.query(`SELECT count(*)::int AS n FROM usra.visit_questions WHERE timeline_event_id = $1`, [e.id])).rows[0].n;
    if (n >= 20) throw bad('That’s 20 questions already. Take one out first.');
    return (await db.query(
      `INSERT INTO usra.visit_questions (household_id, person_id, timeline_event_id, question, created_by_user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [e.household_id, person.id, e.id, parsed.data.text, userId])).rows[0].id as string;
  });
  return c.json({ id }, 201);
});

visitRoutes.patch('/:id/questions/:questionId', async (c) => {
  const userId = c.get('userId');
  const { id, questionId } = c.req.param();
  const parsed = z.object({ asked: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !uuid.safeParse(questionId).success) throw notFound();
  await asUser(userId, async (db) => {
    const { e } = await visitFor(db, userId, id);
    const r = await db.query(`UPDATE usra.visit_questions SET asked_at = CASE WHEN $3 THEN now() END WHERE id = $1 AND timeline_event_id = $2`, [questionId, e.id, parsed.data.asked]);
    if (!r.rowCount) throw notFound();
  });
  return c.json({ ok: true });
});

visitRoutes.delete('/:id/questions/:questionId', async (c) => {
  const userId = c.get('userId');
  const { id, questionId } = c.req.param();
  if (!uuid.safeParse(questionId).success) throw notFound();
  await asUser(userId, async (db) => {
    const { e } = await visitFor(db, userId, id);
    const r = await db.query(`DELETE FROM usra.visit_questions WHERE id = $1 AND timeline_event_id = $2`, [questionId, e.id]);
    if (!r.rowCount) throw notFound();
  });
  return c.json({ ok: true });
});

// ---------- A pass for a driver or nanny ----------
visitRoutes.post('/:id/passes', async (c) => {
  const userId = c.get('userId');
  const line = z.string().trim().max(500).optional();
  const parsed = z.object({ helper: z.string().trim().min(1).max(80), bring: line, note: line }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Say who it is for, like “Driver”.');
  const token = randomBytes(32).toString('base64url');
  const id = await asUser(userId, async (db) => {
    const { e, person } = await visitFor(db, userId, c.req.param('id'));
    if (e.status !== 'scheduled' || e.recurrence_rule || ends(e) <= new Date()) throw bad('A pass is for one visit that’s still to come.');
    const row = (await db.query(
      `INSERT INTO usra.helper_passes (household_id, person_id, timeline_event_id, helper_label, bring, note, token_sha256, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [e.household_id, person.id, e.id, parsed.data.helper, parsed.data.bring || null, parsed.data.note || null, tokenHash(token), userId])).rows[0];
    await logged(db, { householdId: e.household_id, userId, personId: person.id, action: 'pass.created', type: 'helper_pass', id: row.id });
    return row.id as string;
  });
  return c.json({ id, path: `/h/${token}` }, 201);
});

visitRoutes.delete('/:id/passes/:passId', async (c) => {
  const userId = c.get('userId');
  const { id, passId } = c.req.param();
  if (!uuid.safeParse(passId).success) throw notFound();
  await asUser(userId, async (db) => {
    const { e, person } = await visitFor(db, userId, id);
    const r = await db.query(`UPDATE usra.helper_passes SET revoked_at = now() WHERE id = $1 AND timeline_event_id = $2 AND revoked_at IS NULL`, [passId, e.id]);
    if (!r.rowCount) throw notFound();
    await logged(db, { householdId: e.household_id, userId, personId: person.id, action: 'pass.cancelled', type: 'helper_pass', id: passId });
  });
  return c.json({ ok: true });
});

// ---------- BK5: change or cancel what Usra booked ----------
/** Opens a task. Moving: the family chooses a free time next. Cancelling: the message is ready to approve. */
visitRoutes.post('/:id/booking', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ do: z.enum(['change', 'cancel']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Say whether to change it or cancel it.');
  const kind = parsed.data.do;
  const made = await asUser(userId, async (db) => {
    const { e, person } = await visitFor(db, userId, c.req.param('id'), 'request_actions');
    const booking = await bookingBehind(db, e.id);
    if (!booking) throw bad('Usra didn’t book this one, so it can’t change it with the clinic. Please call them.');
    if (e.status !== 'scheduled' || ends(e) <= new Date()) throw bad('Only a visit that’s still to come can be changed.');
    if (e.recurrence_rule || (kind === 'change' && booking.channel !== 'online_booking')) throw bad(`Usra can’t do this online. Please call ${booking.clinic.replace(' (demo)', '')}.`);
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('usra.booking:' || $1, 0))`, [e.id]);
    const open = (await db.query(`SELECT id, kind FROM usra.tasks WHERE source_event_id = $1 AND kind IN ('change', 'cancel') AND status IN ('open', 'waiting')`, [e.id])).rows;
    const same = open.find((t) => t.kind === kind);
    if (same) return { id: same.id as string, task: null };
    // The family changed its mind: the other request stops, so only one can ever be approved.
    for (const t of open) {
      await db.query(`UPDATE usra.actions SET state = 'stopped' WHERE task_id = $1 AND state = 'awaiting_approval'`, [t.id]);
      await db.query(`UPDATE usra.tasks SET status = 'stopped', updated_at = now() WHERE id = $1`, [t.id]);
    }
    const task = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, source_event_id, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, household_id, person_id, source_event_id`,
      [e.household_id, person.id, kind, `${kind === 'change' ? 'Move' : 'Cancel'} ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)} for ${person.name}`.slice(0, 200), booking.need.slice(0, 200), booking.kind, e.id, userId])).rows[0];
    await logged(db, { householdId: e.household_id, userId, personId: person.id, action: 'task.started', type: 'task', id: task.id });
    return { id: task.id as string, task, booking, name: person.name };
  });
  if (made.task && kind === 'cancel') await asAgent(userId, (db) => draftBookingChange(db, made.task, made.booking!, made.name!, null));
  return c.json({ id: made.id }, 201);
});

// ---------- After the visit ----------
/** Further away than this, clinics have no times to offer yet: the reminder in the calendar is enough. */
const BOOK_WITHIN_DAYS = 180;

async function followUps(db: Db, documentId: string) {
  if (!uuid.safeParse(documentId).success) throw notFound();
  const doc = (await db.query(`SELECT person_id FROM usra.inbox_items WHERE id = $1 AND status = 'filed'`, [documentId])).rows[0];
  if (!doc) throw notFound();
  const soon = addDays(localDate(new Date(), TZ), BOOK_WITHIN_DAYS);
  const rows = (await db.query(
    `SELECT e.id, e.title, e.starts_at, e.status, (SELECT t.id FROM usra.tasks t WHERE t.kind = 'booking' AND t.person_id = e.person_id
              AND ((t.source_event_id = e.id AND t.status <> 'stopped') OR (t.status IN ('open', 'waiting') AND lower(t.need) = lower(regexp_replace(e.title, '\\s*\\(recommended\\)$', '', 'i')))) ORDER BY t.created_at DESC LIMIT 1) AS task_id
     FROM usra.timeline_events e JOIN usra.extracted_items x ON x.id = e.source_extracted_item_id
     WHERE x.inbox_item_id = $1 AND 'recommended' = ANY (x.flags) AND e.status <> 'cancelled' ORDER BY e.starts_at`, [documentId])).rows;
  return {
    personId: doc.person_id as string,
    items: rows.map((r) => {
      const dueOn = localDate(r.starts_at, TZ);
      const state = r.task_id ? 'asked' as const : r.status === 'done' ? 'done' as const : dueOn > soon ? 'later' as const : 'ready' as const;
      return { eventId: r.id as string, title: (r.title as string).replace(/\s*\(recommended\)$/i, ''), dueOn, state, taskId: r.task_id as string | null };
    }),
  };
}

followUpRoutes.get('/:id/follow-ups', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const { personId, items } = await followUps(db, c.req.param('id'));
    return { items, canAsk: can((await listPeople(db, userId)).find((p) => p.id === personId), 'request_actions') };
  }));
});

/** The ones the family ticked become bookings to arrange. Each still needs a time and its own OK. */
followUpRoutes.post('/:id/follow-ups', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ eventIds: z.array(uuid).min(1).max(20) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Tick at least one.');
  const { personId, items } = await asUser(userId, (db) => followUps(db, c.req.param('id')));
  const chosen = items.filter((i) => parsed.data.eventIds.includes(i.eventId));
  if (chosen.length !== new Set(parsed.data.eventIds).size || chosen.some((i) => !['ready', 'asked'].includes(i.state))) throw bad('One of those can’t be booked now. Look again.');
  const taskIds: string[] = [];
  for (const i of chosen) taskIds.push(i.taskId ?? await requestBooking(userId, { personId, eventId: i.eventId }));
  return c.json({ taskIds }, 201);
});

// ---------- PR5: who has handled what ----------
const did: Record<string, string> = {
  'timeline.added': 'Added to the calendar', 'timeline.changed': 'Changed in the calendar', 'timeline.done': 'Marked as done', 'timeline.cancelled': 'Took out of the calendar',
  'supply.added': 'Added a medicine', 'supply.refilled': 'Got a new pack', 'inbox.filed': 'Filed a document',
};

handledRoutes.get('/:id/handled', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const people = await listPeople(db, userId);
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!person.canOpen) throw notFound();
    const name = (id: string, n: string | null) => (id === userId ? 'You' : n ?? 'Someone');
    const helpers = (await db.query(`SELECT user_id, name FROM usra.helpers_of($1)`, [person.id])).rows;
    const tasks = (await db.query(
      `SELECT t.*, u.display_name AS starter FROM usra.tasks t JOIN usra.users u ON u.id = t.created_by_user_id
       WHERE t.person_id = $1 AND (t.status IN ('open', 'waiting') OR (t.status = 'done' AND t.updated_at > now() - interval '30 days')) ORDER BY t.updated_at DESC LIMIT 30`, [person.id])).rows;
    const actions = await latestActions(db, tasks.map((t) => t.id));
    const yes = new Map((await db.query(
      `SELECT DISTINCT ON (a.task_id) a.task_id, p.approved_by_user_id AS id, u.display_name AS name FROM usra.approvals p JOIN usra.actions a ON a.id = p.action_id JOIN usra.users u ON u.id = p.approved_by_user_id
       WHERE a.task_id = ANY($1) AND p.decision = 'approved' ORDER BY a.task_id, p.created_at DESC`, [tasks.map((t) => t.id)])).rows.map((r) => [r.task_id, r]));
    const line = (t: Event) => {
      const s = summary(t, actions.get(t.id), people), ok = yes.get(t.id);
      const starter = name(t.created_by_user_id, t.starter);
      return {
        id: `task:${t.id}`, at: t.updated_at as Date, title: s.title.replace(` for ${person.name}`, ''), note: s.note, taskId: t.id as string | null,
        by: !ok ? `${starter} asked Usra` : ok.id === t.created_by_user_id ? `${starter} asked Usra and approved it` : `${starter} asked Usra, ${name(ok.id, ok.name) === 'You' ? 'you' : name(ok.id, ok.name)} approved it`,
      };
    };
    const other = (await db.query(`SELECT * FROM usra.handled_for($1)`, [person.id])).rows.map((r, i) => ({
      id: `log:${i}:${new Date(r.occurred_at).getTime()}`, at: r.occurred_at as Date, title: r.about as string, note: did[r.action], taskId: null as string | null, by: name(r.user_id, r.name),
    }));
    return {
      person: { id: person.id, name: person.name }, helpers: helpers.map((h) => name(h.user_id, h.name)),
      underWay: tasks.filter((t) => t.status !== 'done').map(line),
      done: [...tasks.filter((t) => t.status === 'done').map(line), ...other].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 30),
    };
  }));
});

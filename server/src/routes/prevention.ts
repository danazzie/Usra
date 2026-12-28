// Milestone 6 (RM3–5): vaccines by age, boosters and check-ups, from published guidance only.
// Dates are plain arithmetic on the rule and the record, the same as usra.guidance_due_on():
// no model decides what is due. Usra never says whether someone needs something; it shows the
// published guidance, word for word, with its source.
import { Hono } from 'hono';
import { z } from 'zod';

import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { addDays } from '../dates.ts';
import { bad, notFound } from '../errors.ts';
import { can, type Person } from '../people.ts';
import { personOr404 } from './person.ts';
import { localDate } from './week.ts';

export const preventionRoutes = new Hono<AuthEnv>();
const TZ = 'Asia/Qatar';
const SOON_DAYS = 30;
const UPCOMING_MONTHS = 60;

/** Like Postgres `date + n months`: the day is kept, or clamped to the month's last day. */
export function addMonths(day: string, months: number) {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12), month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

const ageWords = (months: number) => (months === 0 ? 'birth' : months < 24 ? `${months} months` : `${Math.floor(months / 12)} years`);
/** The age range as published: "45 to 69 years". The upper age in a rule is exclusive. */
const agesWords = (from: number, until: number | null) => {
  if (until === null) return from === 0 ? 'Everyone' : `From ${ageWords(from)}`;
  const top = Math.floor((until - 1) / 12);
  return from >= 24 ? `${Math.floor(from / 12)} to ${top} years` : `From ${ageWords(from)}${until <= 216 ? '' : ` to ${top} years`}`;
};

export type PreventionStatus = 'due' | 'soon' | 'later' | 'done' | 'upcoming' | 'no_record';
export type PreventionItem = {
  ruleId: string; code: string; kind: 'vaccine' | 'booster' | 'check_up'; title: string; description: string;
  source: { name: string; url: string }; demo: boolean;
  status: PreventionStatus; dueOn: string | null; overdue: boolean; ages: string;
  last: { factId: string; date: string; label: string } | null;
  reminder: { id: string; status: string; remindAt: string } | null;
};

/** Everything the published guidance says for one person, with where they stand. */
export async function preventionFor(db: Db, personId: string, today = localDate(new Date(), TZ)): Promise<PreventionItem[]> {
  const basics = (await db.query(`SELECT date_of_birth, sex, residence_country FROM usra.person_basics() WHERE person_id = $1`, [personId])).rows[0];
  if (!basics?.date_of_birth || !basics.residence_country) return [];   // with no age or country, Usra stays silent
  const dob: string = basics.date_of_birth;
  const rules = (await db.query(
    `SELECT * FROM usra.guidance_rules WHERE status IN ('approved', 'demo') AND country_code = $1
       AND (sex IS NULL OR sex = $2) AND effective_from <= $3 ORDER BY from_age_months, title`,
    [basics.residence_country, basics.sex, today])).rows;
  const facts = (await db.query(
    `SELECT DISTINCT ON (prevention_code) id, prevention_code, occurred_on, value->>'label' AS label FROM usra.passport_facts
     WHERE person_id = $1 AND status = 'active' AND prevention_code IS NOT NULL
     ORDER BY prevention_code, occurred_on DESC NULLS LAST, id`, [personId])).rows;
  const lastOf = new Map(facts.map((f) => [f.prevention_code, f]));
  const reminders = (await db.query(
    `SELECT id, guidance_rule_id, due_on, status, remind_at FROM usra.reminders
     WHERE person_id = $1 AND guidance_rule_id IS NOT NULL AND status <> 'cancelled' ORDER BY created_at DESC`, [personId])).rows;

  const items: PreventionItem[] = [];
  for (const r of rules) {
    const eligible = addMonths(dob, r.from_age_months);
    const until = r.until_age_months != null ? addMonths(dob, r.until_age_months) : null;
    const f = lastOf.get(r.prevention_code);
    const last = f ? { factId: f.id, date: f.occurred_on, label: f.label } : null;
    const agedOut = until !== null && today >= until;
    let status: PreventionStatus;
    let dueOn: string | null = null;
    if (agedOut && !(f && r.kind === 'vaccine')) continue;
    if (today < eligible) {
      if (eligible > addMonths(today, UPCOMING_MONTHS)) continue;   // too far off to be useful
      status = 'upcoming'; dueOn = eligible;
    }
    else if (r.kind === 'vaccine') { status = f ? 'done' : 'due'; dueOn = f ? null : eligible; }
    else if (!f) { status = r.kind === 'booster' ? 'no_record' : 'due'; dueOn = r.kind === 'booster' ? null : eligible; }
    else {
      dueOn = addMonths(f.occurred_on, r.interval_months);
      status = dueOn <= today ? 'due' : dueOn <= addDays(today, SOON_DAYS) ? 'soon' : 'later';
    }
    const reminder = dueOn ? reminders.find((m) => m.guidance_rule_id === r.id && m.due_on === dueOn) : undefined;
    items.push({
      ruleId: r.id, code: r.prevention_code, kind: r.kind, title: r.title, description: r.description,
      source: { name: r.source_name, url: r.source_url }, demo: r.status === 'demo',
      status, dueOn, overdue: status === 'due' && !!dueOn && dueOn < today, last,
      ages: agesWords(r.from_age_months, r.until_age_months),
      reminder: reminder ? { id: reminder.id, status: reminder.status, remindAt: reminder.remind_at.toISOString() } : null,
    });
  }
  const order: Record<PreventionStatus, number> = { due: 0, soon: 1, no_record: 2, later: 3, upcoming: 4, done: 5 };
  return items.sort((a, b) => order[a.status] - order[b.status] || (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'));
}

/** Due now or soon, and nobody has said "got it" for this due date. */
export const needsAttention = (i: PreventionItem) =>
  (i.status === 'due' || i.status === 'soon') && i.reminder?.status !== 'acknowledged';

async function openPerson(db: Db, userId: string, id: string) {
  const person = await personOr404(db, userId, id);
  if (!person.canOpen || !can(person, 'view_passport')) throw notFound();
  return person;
}

preventionRoutes.get('/:id/prevention', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await openPerson(db, userId, c.req.param('id'));
    const items = await preventionFor(db, person.id);
    return {
      person: { id: person.id, name: person.name },
      demo: items.some((i) => i.demo),
      canAct: can(person, 'manage_timeline'),
      items,
    };
  }));
});

async function itemOr404(db: Db, userId: string, personId: string, ruleId: string): Promise<[Person, PreventionItem]> {
  const person = await openPerson(db, userId, personId);
  if (!can(person, 'manage_timeline')) throw notFound();
  const item = (await preventionFor(db, person.id)).find((i) => i.ruleId === ruleId);
  if (!item) throw notFound();
  return [person, item];
}

/** RM4: remind me, or "got it". A reminder carries no text: it points at the rule and the date. */
preventionRoutes.post('/:id/prevention/:ruleId/reminder', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ action: z.enum(['remind', 'got_it', 'stop']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Something is missing. Try again.');
  const { action } = parsed.data;
  await asUser(userId, async (db) => {
    const [person, item] = await itemOr404(db, userId, c.req.param('id'), c.req.param('ruleId'));
    if (!item.dueOn || item.status === 'done' || item.status === 'upcoming') throw bad('There’s nothing due to be reminded about yet.');
    let id = item.reminder?.id;
    if (!id) {
      if (action === 'stop') return;
      // Two weeks before it's due, at 9 am; tomorrow morning if that has passed.
      const today = localDate(new Date(), TZ);
      const day = [addDays(item.dueOn, -14), addDays(today, 1)].sort().at(-1)!;
      const row = (await db.query(
        `INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, passport_fact_id, due_on, remind_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [person.householdId, person.id, item.kind, item.ruleId, item.kind === 'vaccine' ? null : item.last?.factId ?? null,
         item.dueOn, `${day}T09:00:00+03:00`])).rows[0];
      id = row.id as string;
    }
    if (action !== 'remind') {
      await db.query(`UPDATE usra.reminders SET status = $2 WHERE id = $1 AND status IN ('scheduled', 'sent')`,
        [id, action === 'got_it' ? 'acknowledged' : 'cancelled']);
    }
    await db.query(`INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
                    VALUES ($1, 'user', $2, $3, $4, 'reminder', $5)`, [person.householdId, userId, person.id, `reminder.${action}`, id]);
  });
  return c.json({ ok: true });
});

/** RM5: it was done. Adds it to the record; the next date follows from the guidance. */
preventionRoutes.post('/:id/prevention/:ruleId/done', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ date: z.iso.date(), place: z.string().trim().max(300).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Give the date like 2026-03-14.');
  const today = localDate(new Date(), TZ);
  if (parsed.data.date > today) throw bad('That date hasn’t happened yet.');
  const id = await asUser(userId, async (db) => {
    const [person, item] = await itemOr404(db, userId, c.req.param('id'), c.req.param('ruleId'));
    const basics = (await db.query(`SELECT date_of_birth FROM usra.person_basics() WHERE person_id = $1`, [person.id])).rows[0];
    if (basics?.date_of_birth && parsed.data.date < basics.date_of_birth) throw bad('That’s before they were born.');
    const row = (await db.query(
      `INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, prevention_code, occurred_on)
       VALUES ($1, $2, $3, $4, 'self_entered', $5, $6, $7) RETURNING id`,
      [person.householdId, person.id, item.kind === 'check_up' ? 'check_up' : 'immunisation_record',
       { label: item.title, ...(parsed.data.place ? { place: parsed.data.place } : {}) }, userId, item.code, parsed.data.date])).rows[0];
    if (item.reminder && ['scheduled', 'sent'].includes(item.reminder.status)) {
      await db.query(`UPDATE usra.reminders SET status = 'acknowledged' WHERE id = $1`, [item.reminder.id]);
    }
    await db.query(`INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
                    VALUES ($1, 'user', $2, $3, 'passport.fact_added', 'passport_fact', $4)`, [person.householdId, userId, person.id, row.id]);
    return row.id as string;
  });
  return c.json({ id }, 201);
});

// Milestone 5: Access Navigator (finds options, drafts), Follow-through Coordinator (acts only
// on a matching approval) and the SIMULATED other side. No real clinic, pharmacy or optician is
// contacted: every counterparty in the MVP directory is fictional and its replies are written here.
import { randomInt } from 'node:crypto';

import type { Db } from '../db.ts';
import { addDays } from '../dates.ts';
import { calendar, localDate, localTime, type CalendarItem } from '../routes/week.ts';

export const TZ = 'Asia/Qatar';
const at = (day: string, time: string) => new Date(`${day}T${time}:00+03:00`);   // Qatar has no daylight saving
export const spoken = (d: Date) => {
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
  const [h, m] = localTime(d, TZ).split(':').map(Number);
  return `${day}, ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

export type Slot = { id: string; startsAt: Date; endsAt: Date; clash: string | null };
export type Option = {
  counterpartyId: string; name: string; area: string | null; travelMinutes: number | null;
  network: { status: 'listed' | 'not_listed' | 'unknown'; text: string };
  slots: Slot[]; best: Slot | null; why: string;
};

const kindFor = (need: string) => (/dent|teeth|tooth/i.test(need) ? 'dentist' : /eye|vision|sight/i.test(need) ? 'clinic' : 'clinic');

/** BK3: does this time clash with anything in the family's week? Checks the person and the one booking. */
function clashFor(slot: { startsAt: Date; endsAt: Date }, items: CalendarItem[], names: Map<string, string>) {
  const margin = 30 * 60_000;
  for (const e of items) {
    if (!e.time || e.status === 'cancelled') continue;
    const start = at(e.date, e.time).getTime();
    const end = e.endTime ? at(e.date, e.endTime).getTime() : start + 60 * 60_000;
    if (start < slot.endsAt.getTime() + margin && end > slot.startsAt.getTime() - margin) {
      return `Close to ${names.get(e.personId) ?? 'someone'}’s ${e.title.toLowerCase()} at ${spoken(new Date(start)).split(', ')[1]}`;
    }
  }
  return null;
}

/** BK2: options compared by what the plan lists, travel time and free times before the due date. */
export async function findOptions(db: Db, userId: string, task: { person_id: string; need: string; counterparty_kind: string | null; due_by: string | null }, people: { id: string; name: string; relation: string }[]) {
  const today = localDate(new Date(), TZ);
  const until = task.due_by && task.due_by > addDays(today, 2) ? task.due_by : addDays(today, 21);
  const kind = task.counterparty_kind ?? kindFor(task.need);
  const insurer = (await db.query(
    `SELECT insurer_name FROM usra.coverages WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [task.person_id])).rows[0]?.insurer_name as string | undefined;
  const me = people.find((p) => p.relation === 'self')?.id;
  const week = (await calendar(db, userId, today, until)).filter((e) => e.personId === task.person_id || e.personId === me);
  const names = new Map(people.map((p) => [p.id, p.name]));

  const places = (await db.query(
    `SELECT id, name, area, travel_minutes, networks, network_checked FROM usra.counterparties
     WHERE kind = $1 AND channel = 'online_booking' ORDER BY travel_minutes`, [kind])).rows;
  const options: Option[] = [];
  for (const c of places) {
    const free = (await db.query(
      `SELECT id, starts_at, ends_at FROM usra.counterparty_slots
       WHERE counterparty_id = $1 AND taken_at IS NULL AND starts_at > now() + interval '2 hours' AND starts_at < ($2::date + 1)::timestamptz
       ORDER BY starts_at LIMIT 12`, [c.id, until])).rows;
    const slots: Slot[] = free.map((s) => ({ id: s.id, startsAt: s.starts_at, endsAt: s.ends_at, clash: clashFor({ startsAt: s.starts_at, endsAt: s.ends_at }, week, names) }));
    const listed = insurer ? (c.networks as string[]).includes(insurer) : null;
    const network = listed === null ? { status: 'unknown' as const, text: 'No insurance card on file' }
      : listed ? { status: 'listed' as const, text: `Listed in ${insurer}’s network` }
      : { status: 'not_listed' as const, text: `Not listed in ${insurer}’s network` };
    const best = slots.find((s) => !s.clash) ?? null;
    options.push({
      counterpartyId: c.id, name: c.name, area: c.area, travelMinutes: c.travel_minutes, network, slots: slots.slice(0, 6), best,
      why: [c.travel_minutes !== null ? `${c.travel_minutes} min away` : null, best ? `free ${spoken(best.startsAt)}` : 'no free time before the due date'].filter(Boolean).join(' · '),
    });
  }
  // Listed in the plan first, then a free time that fits the week, then the shortest trip.
  const score = (o: Option) => (o.network.status === 'listed' ? 0 : 100) + (o.best ? 0 : 1000) + (o.travelMinutes ?? 60);
  return { options: options.sort((a, b) => score(a) - score(b)).slice(0, 3), dueBy: until, insurer: insurer ?? null };
}

/** Access Navigator: drafts the booking. Nothing leaves Usra until a person approves this exact payload. */
export type PersonForDraft = { display_name: string; date_of_birth: string | null; is_minor: boolean; card: { insurer_name: string; member_number: string } | null };

/** Read as the user (the agent role cannot read people's records), then handed to the drafting step. */
export async function personForDraft(db: Db, personId: string): Promise<PersonForDraft> {
  const person = (await db.query(
    `SELECT p.display_name, p.is_minor, b.date_of_birth FROM usra.persons p LEFT JOIN usra.person_basics() b ON b.person_id = p.id WHERE p.id = $1`, [personId])).rows[0];
  const card = (await db.query(
    `SELECT insurer_name, member_number FROM usra.coverages WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [personId])).rows[0] ?? null;
  return { ...person, card };
}

export async function draftBooking(db: Db, task: { id: string; household_id: string; person_id: string; need: string }, slotId: string, person: PersonForDraft) {
  const slot = (await db.query(
    `SELECT s.id, s.starts_at, s.ends_at, c.id AS cid, c.name, c.networks FROM usra.counterparty_slots s
     JOIN usra.counterparties c ON c.id = s.counterparty_id WHERE s.id = $1 AND s.taken_at IS NULL`, [slotId])).rows[0];
  if (!slot) return null;
  const card = person.card;
  const name = person.display_name as string;
  const discloses = [
    `${name}’s name and date of birth`,
    ...(card ? [`${person.is_minor ? 'His or her' : 'The'} insurance card: ${card.insurer_name}, ending ${String(card.member_number).replace(/\s/g, '').slice(-2)}`] : []),
    'Your phone number, for the clinic’s reminder',
  ].map((s) => s.replace('His or her', `${name}’s`));
  const payload = {
    action: 'book_online', to: slot.cid, slot_id: slot.id, starts_at: slot.starts_at.toISOString(), need: task.need,
    for: { name, date_of_birth: person.date_of_birth }, insurance: card ? { insurer: card.insurer_name, member_number: card.member_number } : null,
  };
  await db.query(`UPDATE usra.actions SET state = 'declined' WHERE task_id = $1 AND state = 'awaiting_approval'`, [task.id]);
  const row = (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
     VALUES ($1, $2, $3, $4, 'online_booking', 'book', $5, $6, $7) RETURNING id`,
    [task.household_id, task.person_id, task.id, slot.cid, payload, discloses, `Book ${task.need.toLowerCase()} for ${name}, ${spoken(slot.starts_at)}.`])).rows[0];
  return row.id as string;
}

const turn = (db: Db, a: { household_id: string; id: string }, direction: 'out' | 'in' | 'note', content: string) =>
  db.query(`INSERT INTO usra.conversation_turns (household_id, action_id, direction, content) VALUES ($1, $2, $3, $4)`, [a.household_id, a.id, direction, content]);

/**
 * Follow-through Coordinator. Runs an action only if an approval covers its exact payload, then
 * plays the other side (simulated). userId is the person who approved: the outcome is filed as theirs.
 */
export async function execute(db: Db, userId: string, actionId: string): Promise<'done' | 'refused' | 'waiting'> {
  const a = (await db.query(
    `SELECT a.*, c.name AS counterparty_name FROM usra.actions a JOIN usra.counterparties c ON c.id = a.counterparty_id WHERE a.id = $1`, [actionId])).rows[0];
  if (!a || a.state !== 'approved') return 'refused';
  const ok = (await db.query(
    `SELECT 1 FROM usra.approvals WHERE action_id = $1 AND payload_sha256 = $2 AND decision = 'approved'`, [a.id, a.payload_sha256])).rowCount;
  if (!ok) {
    await turn(db, a, 'note', 'Not sent: what was approved no longer matches. Usra will ask again.');
    await db.query(`UPDATE usra.actions SET state = 'failed' WHERE id = $1`, [a.id]);
    return 'refused';
  }
  const p = a.payload;
  const set = (state: string, result: object = {}) => db.query(`UPDATE usra.actions SET state = $2, result = result || $3 WHERE id = $1`, [a.id, state, result]);
  const task = (status: string) => db.query(`UPDATE usra.tasks SET status = $2, updated_at = now() WHERE id = $1`, [a.task_id, status]);

  if (a.kind === 'book') {
    const when = new Date(p.starts_at);
    await turn(db, a, 'out', `Booking request to ${a.counterparty_name}: ${p.need} for ${p.for.name}, ${spoken(when)}.${p.insurance ? ` Insurance: ${p.insurance.insurer}.` : ''}`);
    const taken = p.slot_id ? (await db.query(
      `UPDATE usra.counterparty_slots SET taken_at = now() WHERE id = $1 AND taken_at IS NULL RETURNING ends_at`, [p.slot_id])).rows[0] : { ends_at: new Date(when.getTime() + 30 * 60_000) };
    if (!taken) {
      await turn(db, a, 'in', 'Sorry, that time has just been taken.');
      await set('needs_family', { problem: 'slot_taken' });
      await task('open');
      return 'waiting';
    }
    const reference = `${a.counterparty_id.split('-').map((w: string) => w[0]).join('').toUpperCase()}-${randomInt(1000, 9999)}`;
    await turn(db, a, 'in', `Confirmed for ${spoken(when)}. Reference ${reference}. Please arrive 10 minutes early with the insurance card.`);
    // BK4: into the family calendar, with a reminder the evening before.
    const event = (await db.query(
      `INSERT INTO usra.timeline_events (household_id, person_id, kind, title, notes, location, starts_at, ends_at, created_by_user_id)
       VALUES ($1, $2, 'appointment', $3, $4, $5, $6, $7, $8) RETURNING id`,
      [a.household_id, a.person_id, p.need, `Booked by Usra. Reference ${reference}. Reminder the evening before.`, a.counterparty_name, when, taken.ends_at, userId])).rows[0];
    const source = (await db.query(`SELECT source_event_id FROM usra.tasks WHERE id = $1`, [a.task_id])).rows[0]?.source_event_id;
    if (source) await db.query(`UPDATE usra.timeline_events SET status = 'done' WHERE id = $1 AND status = 'scheduled'`, [source]);
    await set('confirmed', { reference, event_id: event.id, starts_at: p.starts_at });
    await task('done');
    return 'done';
  }

  if (a.kind === 'send_card') {
    await turn(db, a, 'out', 'Insurance card, front and back');
    await turn(db, a, 'in', 'Received, thank you. We’ll message as soon as the insurer approves.');
    await set('waiting_reply', { sent_at: new Date().toISOString() });
    await task('waiting');
    return 'waiting';
  }

  if (a.kind === 'call') {
    if (a.scheduled_for && new Date(a.scheduled_for) > new Date()) return 'waiting';
    await turn(db, a, 'out', `Hello, this is Usra, an assistant calling for ${String(p.for).replace(/\.$/, "")}. Her hearing aids are due for their six-month service. Do you have ${p.ask.replace(/^a /, 'a ')}?`);
    // The clinic offers two weekday mornings; the family chooses. Nothing is booked yet.
    const offers: string[] = [];
    for (let d = 1; offers.length < 2 && d < 14; d++) {
      const day = addDays(localDate(new Date(), TZ), d);
      const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (dow === 5 || dow === 6) continue;   // Friday and Saturday
      offers.push(at(day, offers.length === 0 ? '09:30' : '10:00').toISOString());
    }
    await turn(db, a, 'in', `Yes, we can do ${offers.map((o) => spoken(new Date(o))).join(' or ')}. Which suits her?`);
    await turn(db, a, 'note', 'Call ended after 1 minute 40 seconds. Nothing was booked.');
    await set('needs_family', { offers });
    await task('open');
    return 'waiting';
  }
  return 'refused';
}

/** After a call: the family picks one of the offered times. That is a new action, and needs its own OK. */
export async function draftFromOffer(db: Db, callId: string, offer: string, personName: string) {
  const a = (await db.query(`SELECT * FROM usra.actions WHERE id = $1 AND state = 'needs_family'`, [callId])).rows[0];
  if (!a || !(a.result.offers ?? []).includes(offer)) return null;
  const person = { display_name: personName };
  const need = 'Hearing aid service';
  const payload = { action: 'book_by_phone', to: a.counterparty_id, starts_at: offer, need, for: { name: a.payload.for }, after_call: a.id };
  const row = (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
     VALUES ($1, $2, $3, $4, 'phone', 'book', $5, $6, $7) RETURNING id`,
    [a.household_id, a.person_id, a.task_id, a.counterparty_id, payload, [`${person.display_name}’s first name and initial`, 'The time you chose'],
     `Book ${need.toLowerCase()} for ${person.display_name}, ${spoken(new Date(offer))}.`])).rows[0];
  await db.query(`UPDATE usra.actions SET state = 'confirmed', result = result || '{"answered": true}' WHERE id = $1`, [a.id]);
  return row.id as string;
}

/** Calls whose time has come, for the people this user can see. Run on read: nothing waits in memory. */
export async function runDue(db: Db, userId: string) {
  const due = (await db.query(
    `SELECT a.id FROM usra.actions a JOIN usra.approvals p ON p.action_id = a.id AND p.payload_sha256 = a.payload_sha256 AND p.decision = 'approved'
     WHERE a.state = 'approved' AND a.kind = 'call' AND a.scheduled_for <= now()`)).rows;
  for (const d of due) await execute(db, userId, d.id);
}

/** MS5: where an order is, worked out from the courier's window (simulated). */
export function deliveryStatus(d: { ordered_at: Date; window_start: Date; window_end: Date; delivered_at: Date | null; problem: string | null }, now = new Date()) {
  if (d.problem) return { step: 'problem', text: d.problem };
  if (d.delivered_at || now > d.window_end) return { step: 'delivered', text: 'Delivered' };
  if (now >= new Date(d.window_start.getTime() - 30 * 60_000)) return { step: 'on_the_way', text: 'On the way' };
  if (now >= new Date(d.window_start.getTime() - 6 * 3600_000)) return { step: 'packed', text: 'Packed at the pharmacy' };
  return { step: 'ordered', text: 'Ordered' };
}

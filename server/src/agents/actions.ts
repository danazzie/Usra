// Milestone 5: Access Navigator (finds options, drafts), Follow-through Coordinator (acts only
// on a matching approval) and the SIMULATED other side. No real clinic, pharmacy or optician is
// contacted: every counterparty in the MVP directory is fictional and its replies are written here.
import { randomInt } from 'node:crypto';

import type { Db } from '../db.ts';
import { addDays } from '../dates.ts';
import { calendar, localDate, localTime, type CalendarItem } from '../routes/week.ts';
import { askInsurer, insurerAnswers } from './preapproval.ts';
import { insideStandingOrder, runRepeats, startRepeat } from './repeat.ts';

export const TZ = 'Asia/Qatar';
const at = (day: string, time: string) => new Date(`${day}T${time}:00+03:00`);   // Qatar has no daylight saving
export const spoken = (d: Date) => {
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
  const [h, m] = localTime(d, TZ).split(':').map(Number);
  return `${day}, ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

/** "Eyesight check" inside a sentence is "eyesight check", but "MRI scan" keeps its capitals. */
export const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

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

/**
 * BK2: options compared by what the plan lists, travel time and free times before the due date.
 * BK5: to move a booking, only the clinic that has it; the booking itself doesn't count as a clash.
 */
export async function findOptions(db: Db, userId: string, task: { person_id: string; need: string; counterparty_kind: string | null; due_by: string | null }, people: { id: string; name: string; relation: string }[], moving?: { counterpartyId: string; eventId: string }) {
  const today = localDate(new Date(), TZ);
  const until = task.due_by && task.due_by > addDays(today, 2) ? task.due_by : addDays(today, 21);
  const kind = task.counterparty_kind ?? kindFor(task.need);
  const insurer = (await db.query(
    `SELECT insurer_name FROM usra.coverages WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [task.person_id])).rows[0]?.insurer_name as string | undefined;
  const me = people.find((p) => p.relation === 'self')?.id;
  const week = (await calendar(db, userId, today, until)).filter((e) => (e.personId === task.person_id || e.personId === me) && e.eventId !== moving?.eventId);
  const names = new Map(people.map((p) => [p.id, p.name]));

  const places = (await db.query(
    `SELECT id, name, area, travel_minutes, networks, network_checked FROM usra.counterparties
     WHERE channel = 'online_booking' AND CASE WHEN $2::text IS NULL THEN kind = $1 ELSE id = $2 END ORDER BY travel_minutes`, [kind, moving?.counterpartyId ?? null])).rows;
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
    [task.household_id, task.person_id, task.id, slot.cid, payload, discloses, `Book ${lowerFirst(task.need)} for ${name}, ${spoken(slot.starts_at)}.`])).rows[0];
  return row.id as string;
}

/** AP6: how the clinic's answer differs from what was approved. Shown side by side, before a new yes. */
export type Change = { what: string; was: string; now: string };
/** The simulated clinics that answer a request with a different time and a price, so the family is asked again. */
const answersDifferently: Record<string, { minutesLater: number; price: string }> = {
  'al-waab-smile': { minutesLater: 15, price: 'QAR 150' },
  'west-bay-family': { minutesLater: 15, price: 'QAR 200' },
};
export const plainName = (name: string) => name.replace(' (demo)', '');

export const turn = (db: Db, a: { household_id: string; id: string }, direction: 'out' | 'in' | 'note', content: string) =>
  db.query(`INSERT INTO usra.conversation_turns (household_id, action_id, direction, content) VALUES ($1, $2, $3, $4)`, [a.household_id, a.id, direction, content]);

/**
 * Follow-through Coordinator. Runs an action only if an approval covers its exact payload, then
 * plays the other side (simulated). userId is the person who approved: the outcome is filed as theirs.
 */
export async function execute(db: Db, userId: string, actionId: string): Promise<'done' | 'refused' | 'waiting' | 'changed'> {
  const a = (await db.query(
    `SELECT a.*, c.name AS counterparty_name FROM usra.actions a JOIN usra.counterparties c ON c.id = a.counterparty_id WHERE a.id = $1`, [actionId])).rows[0];
  if (!a || a.state !== 'approved') return 'refused';
  const ok = (await db.query(
    `SELECT 1 FROM usra.approvals WHERE action_id = $1 AND payload_sha256 = $2 AND decision = 'approved'`, [a.id, a.payload_sha256])).rowCount;
  // AP8: a repeat order needs no new yes while it stays inside the one the family approved.
  if (!ok && !(await insideStandingOrder(db, userId, a))) {
    await turn(db, a, 'note', 'Not sent: what was approved no longer matches. Usra will ask again.');
    await db.query(`UPDATE usra.actions SET state = 'failed' WHERE id = $1`, [a.id]);
    return 'refused';
  }
  const p = a.payload;
  const set = (state: string, result: object = {}) => db.query(`UPDATE usra.actions SET state = $2, result = result || $3 WHERE id = $1`, [a.id, state, result]);
  const task = (status: string) => db.query(`UPDATE usra.tasks SET status = $2, updated_at = now() WHERE id = $1`, [a.task_id, status]);

  if (a.kind === 'change' || a.kind === 'cancel') return changeBooking(db, a, set, task);
  if (a.kind === 'order') return placeOrder(db, a, set, task);
  if (a.kind === 'preapproval') return askInsurer(db, a, set, task);
  if (a.kind === 'repeat') return startRepeat(db, userId, a, set, task);

  if (a.kind === 'book') {
    const when = new Date(p.starts_at);
    const other = p.agreed ? undefined : answersDifferently[a.counterparty_id];
    if (other && p.slot_id && (await db.query(`SELECT 1 FROM usra.counterparty_slots WHERE id = $1 AND taken_at IS NULL`, [p.slot_id])).rowCount) {
      await askAgain(db, a, new Date(when.getTime() + other.minutesLater * 60_000), other.price);
      await task('open');
      return 'changed';
    }
    await turn(db, a, 'out', p.agreed ? `Yes, please go ahead: ${p.need} for ${p.for.name}, ${spoken(when)}${p.price ? `, ${p.price}` : ''}.` : `Booking request to ${a.counterparty_name}: ${p.need} for ${p.for.name}, ${spoken(when)}.${p.insurance ? ` Insurance: ${p.insurance.insurer}.` : ''}`);
    const taken = p.slot_id ? (await db.query(
      `UPDATE usra.counterparty_slots SET taken_at = now() WHERE id = $1 AND taken_at IS NULL RETURNING ends_at + make_interval(secs => $2::float8 - extract(epoch FROM starts_at)::float8) AS ends_at`, [p.slot_id, when.getTime() / 1000])).rows[0] : { ends_at: new Date(when.getTime() + 30 * 60_000) };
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
    await set('confirmed', { reference, event_id: event.id, starts_at: p.starts_at, bring: ['Arrive 10 minutes early', 'Insurance card'] });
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

export type ActionRow = { id: string; household_id: string } & Record<string, any>;
export type SetState = (state: string, result?: object) => Promise<unknown>;

/** AP6: the clinic's answer is not what was approved, so nothing is booked and a new request waits for a new yes. */
async function askAgain(db: Db, a: ActionRow, when: Date, price: string) {
  const p = a.payload, clinic = plainName(a.counterparty_name), was = new Date(p.starts_at);
  const time = (d: Date) => spoken(d).split(', ')[1];
  await turn(db, a, 'out', `Booking request to ${a.counterparty_name}: ${p.need} for ${p.for.name}, ${spoken(was)}.${p.insurance ? ` Insurance: ${p.insurance.insurer}.` : ''}`);
  await turn(db, a, 'in', `We can see ${p.for.name} that day, but at ${time(when)}, not ${time(was)}. The visit costs ${price}, paid at the clinic. Shall we book it?`);
  await turn(db, a, 'note', 'This is not what was approved. Nothing was booked: Usra asks you again.');
  const changes: Change[] = [{ what: 'Time', was: spoken(was), now: spoken(when) }, { what: 'Price', was: 'None given', now: `${price}, paid at the clinic` }];
  const next = (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose, created_at)
     VALUES ($1, $2, $3, $4, $5, 'book', $6, $7, $8, clock_timestamp()) RETURNING id`,
    [a.household_id, a.person_id, a.task_id, a.counterparty_id, a.channel, { ...p, starts_at: when.toISOString(), price, agreed: { after: a.id, changes } }, a.discloses,
     `${clinic} changed the time and the price. Book ${lowerFirst(p.need)} for ${p.for.name}, ${spoken(when)}, ${price}.`])).rows[0];
  await db.query(`UPDATE usra.actions SET state = 'failed', result = result || $2 WHERE id = $1`, [a.id, { problem: 'clinic_changed', replaced_by: next.id }]);
}

// ---------- BK5: change or cancel a booking ----------
export type Booking = { action_id: string; counterparty_id: string; clinic: string; channel: string; kind: string; slot_id: string | null; reference: string | null; bring: string[]; need: string };
/** The booking Usra made behind a calendar entry, if it made one. */
export async function bookingBehind(db: Db, eventId: string): Promise<Booking | null> {
  return (await db.query<Booking>(
    `SELECT a.id AS action_id, a.counterparty_id, c.name AS clinic, c.kind, a.channel, a.payload->>'slot_id' AS slot_id, a.result->>'reference' AS reference,
            coalesce(a.result->'bring', '[]') AS bring, coalesce(a.payload->>'need', t.need, t.title) AS need
     FROM usra.actions a JOIN usra.counterparties c ON c.id = a.counterparty_id JOIN usra.tasks t ON t.id = a.task_id
     WHERE a.result->>'event_id' = $1 AND a.state = 'confirmed' AND a.kind IN ('book', 'call', 'change') ORDER BY a.created_at DESC LIMIT 1`, [eventId])).rows[0] ?? null;
}

type ChangeTask = { id: string; household_id: string; person_id: string; source_event_id: string };
/** Drafts the message to the clinic. slotId: the new time; without one it is a cancellation. Nothing is sent yet. */
export async function draftBookingChange(db: Db, task: ChangeTask, booking: Booking, name: string, slotId: string | null) {
  const event = (await db.query(`SELECT starts_at FROM usra.timeline_events WHERE id = $1 AND status = 'scheduled'`, [task.source_event_id])).rows[0];
  const slot = slotId ? (await db.query(
    `SELECT id, starts_at FROM usra.counterparty_slots WHERE id = $1 AND counterparty_id = $2 AND taken_at IS NULL`, [slotId, booking.counterparty_id])).rows[0] : null;
  if (!event || (slotId && !slot)) return null;
  const kind = slot ? 'change' : 'cancel';
  const payload = {
    action: `${kind}_booking`, to: booking.counterparty_id, event_id: task.source_event_id, reference: booking.reference, need: booking.need, for: { name },
    from: event.starts_at.toISOString(), old_slot_id: booking.slot_id, bring: booking.bring, ...(slot ? { starts_at: slot.starts_at.toISOString(), slot_id: slot.id } : {}),
  };
  const purpose = slot ? `Move ${lowerFirst(booking.need)} for ${name} from ${spoken(event.starts_at)} to ${spoken(slot.starts_at)}.` : `Cancel ${lowerFirst(booking.need)} for ${name}, ${spoken(event.starts_at)}.`;
  await db.query(`UPDATE usra.actions SET state = 'declined' WHERE task_id = $1 AND state = 'awaiting_approval'`, [task.id]);
  return (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [task.household_id, task.person_id, task.id, booking.counterparty_id, booking.channel, kind, payload,
     [`${name}’s name`, ...(booking.reference ? [`The booking reference, ${booking.reference}`] : []), ...(slot ? ['The new time you chose'] : [])], purpose])).rows[0].id as string;
}

/** Runs only from execute(), after the approval is checked. The calendar changes only once the clinic has confirmed. */
async function changeBooking(db: Db, a: ActionRow, set: SetState, task: (status: string) => Promise<unknown>) {
  const p = a.payload, was = new Date(p.from);
  // The yes was for the booking as it stood. If that has moved or gone since, it no longer applies.
  const event = (await db.query(`SELECT starts_at, status FROM usra.timeline_events WHERE id = $1 FOR UPDATE`, [p.event_id])).rows[0];
  if (!event || event.status !== 'scheduled' || event.starts_at.getTime() !== was.getTime()) {
    await turn(db, a, 'note', 'Not sent: the booking changed after this was prepared. Open it in the calendar and ask again.');
    await set('failed', { problem: 'booking_moved' });
    await task('stopped');
    return 'refused' as const;
  }
  const about = `${p.need} for ${p.for.name}, ${spoken(was)}${p.reference ? `, reference ${p.reference}` : ''}`;
  if (a.kind === 'cancel') {
    await turn(db, a, 'out', `Please cancel this booking: ${about}.`);
    await turn(db, a, 'in', 'Cancelled. There is nothing to pay. We hope to see you another time.');
    await db.query(`UPDATE usra.timeline_events SET status = 'cancelled' WHERE id = $1`, [p.event_id]);
    await set('confirmed', { reference: p.reference, event_id: p.event_id });
  } else {
    const when = new Date(p.starts_at);
    await turn(db, a, 'out', `Please move this booking: ${about}. New time: ${spoken(when)}.`);
    const taken = (await db.query(`UPDATE usra.counterparty_slots SET taken_at = now() WHERE id = $1 AND taken_at IS NULL RETURNING ends_at`, [p.slot_id])).rows[0];
    if (!taken) {
      await turn(db, a, 'in', 'Sorry, that time has just been taken. The booking is still at its old time.');
      await set('needs_family', { problem: 'slot_taken' });
      await task('open');
      return 'waiting' as const;
    }
    await turn(db, a, 'in', `Moved to ${spoken(when)}. The reference stays the same.`);
    await db.query(`UPDATE usra.timeline_events SET starts_at = $2::timestamptz, ends_at = $3, next_occurrence_at = CASE WHEN next_occurrence_at IS NULL THEN NULL ELSE $2::timestamptz END WHERE id = $1`, [p.event_id, when, taken.ends_at]);
    await set('confirmed', { reference: p.reference, event_id: p.event_id, starts_at: p.starts_at, bring: p.bring ?? [] });
  }
  if (p.old_slot_id) await db.query(`UPDATE usra.counterparty_slots SET taken_at = NULL WHERE id = $1`, [p.old_slot_id]);
  await task('done');
  return 'done' as const;
}

// ---------- MS4: reorder a medicine ----------
const PHARMACY = 'wellcare-pharmacy';
type Supply = { id: string; name: string; quantity: string; unit: string };
/** The same medicine and pack as last time, as the family recorded it. Usra never changes either. */
export async function draftOrder(db: Db, task: { id: string; household_id: string; person_id: string }, supply: Supply, person: { name: string; home: string }) {
  const pack = `${Number(supply.quantity)} ${supply.unit}`;
  const payload = { action: 'order_refill', to: PHARMACY, supply_id: supply.id, item: supply.name, pack, for: { name: person.name }, deliver_to: person.home };
  return (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
     SELECT $1, $2, $3, c.id, c.channel, 'order', $5, $6, 'Order ' || $7::text || ' for ' || $8::text || ' from ' || replace(c.name, ' (demo)', '') || '.'
     FROM usra.counterparties c WHERE c.id = $4 RETURNING id`,
    [task.household_id, task.person_id, task.id, PHARMACY, payload,
     [`${person.name}’s name and date of birth`, `The medicine and pack: ${supply.name}, ${pack}`, 'The delivery address and your phone number'], supply.name, person.name])).rows[0].id as string;
}

async function placeOrder(db: Db, a: ActionRow, set: SetState, task: (status: string) => Promise<unknown>) {
  const p = a.payload;
  const coming = (await db.query(`SELECT 1 FROM usra.deliveries WHERE supply_id = $1 AND delivered_at IS NULL AND window_end > now()`, [p.supply_id])).rowCount;
  if (coming) {
    await turn(db, a, 'note', 'Not sent: this medicine is already on its way.');
    await set('failed', { problem: 'already_coming' });
    await task('stopped');
    return 'refused' as const;
  }
  const orderRef = `#${randomInt(48300, 99999)}`;
  let day = addDays(localDate(new Date(), TZ), 2);
  if (new Date(`${day}T12:00:00Z`).getUTCDay() === 5) day = addDays(day, 1);   // no deliveries on Friday
  const from = at(day, '14:00'), to = at(day, '16:00');
  await turn(db, a, 'out', `Repeat order for ${p.for.name}: ${p.item}, ${p.pack}, ${p.agreed ? `QAR ${p.price}, as you told us` : 'the same as last time'}. Please check the prescription before sending it.`);
  await turn(db, a, 'in', `Thank you. The prescription on file is valid. Order ${orderRef}, delivered ${spoken(from)} to ${spoken(to).split(', ')[1]}. Please pay the courier.`);
  await db.query(
    `INSERT INTO usra.deliveries (household_id, person_id, counterparty_id, title, order_ref, address_label, window_start, window_end, supply_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [a.household_id, a.person_id, a.counterparty_id, `${p.item}, ${p.pack}`.slice(0, 200), orderRef, p.deliver_to, from, to, p.supply_id]);
  await set('confirmed', { reference: orderRef, delivery_from: from.toISOString() });
  await task('done');
  return 'done' as const;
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

/** Calls, insurers' answers and repeat orders whose time has come, for the people this user can see. Run on read: nothing waits in memory. */
export async function runDue(db: Db, userId: string) {
  const due = (await db.query(
    `SELECT a.id FROM usra.actions a JOIN usra.approvals p ON p.action_id = a.id AND p.payload_sha256 = a.payload_sha256 AND p.decision = 'approved'
     WHERE a.state = 'approved' AND a.kind = 'call' AND a.scheduled_for <= now()`)).rows;
  for (const d of due) await execute(db, userId, d.id);
  await insurerAnswers(db);
  await runRepeats(db, userId);
}

/** MS5: where an order is, worked out from the courier's window (simulated). */
export function deliveryStatus(d: { ordered_at: Date; window_start: Date; window_end: Date; delivered_at: Date | null; problem: string | null }, now = new Date()) {
  if (d.problem) return { step: 'problem', text: d.problem };
  if (d.delivered_at || now > d.window_end) return { step: 'delivered', text: 'Delivered' };
  if (now >= new Date(d.window_start.getTime() - 30 * 60_000)) return { step: 'on_the_way', text: 'On the way' };
  if (now >= new Date(d.window_start.getTime() - 6 * 3600_000)) return { step: 'packed', text: 'Packed at the pharmacy' };
  return { step: 'ordered', text: 'Ordered' };
}

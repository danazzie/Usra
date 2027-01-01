import { Hono } from 'hono';
import { z } from 'zod';

import { bookingBehind, deliveryStatus, draftBooking, draftBookingChange, draftFromOffer, execute, findOptions, personForDraft, runDue, spoken, TZ } from '../agents/actions.ts';
import { resumeBooking, startBooking, waitingFor } from '../agents/booking-graph.ts';
import type { AuthEnv } from '../auth.ts';
import { asAgent, asUser, type Db } from '../db.ts';
import { draftPreapproval, insurerOf, lettersFor } from '../agents/preapproval.ts';
import { qar } from '../agents/repeat.ts';
import { logged } from '../audit.ts';
import { bad, notFound } from '../errors.ts';
import { can, listPeople, type Person } from '../people.ts';
import { localDate } from './week.ts';

export const taskRoutes = new Hono<AuthEnv>();
const uuid = z.uuid();

const channelWords: Record<string, string> = { online_booking: 'Online booking', whatsapp: 'WhatsApp', phone: 'Phone call' };

type Row = Record<string, any>;
const channelOf = (a: Row) => (['order', 'repeat'].includes(a.kind) ? 'Online order' : a.kind === 'preapproval' ? 'Insurer’s website' : channelWords[a.channel]);
const choosable = (t: Row) => t.kind === 'booking' || t.kind === 'change';
const problems: Record<string, string> = {
  booking_moved: 'Not sent: the booking changed first. Ask again from the calendar.', already_coming: 'Not ordered: it is already on its way.',
  insurer_no: 'The insurer said no. Read why.', supply_changed: 'Not set up: the medicine changed first.',
};

/** What the list shows for a task: where it stands, and whether it waits for the person. */
export function summary(t: Row, full: Row | undefined, people: Person[]) {
  // Lists show the plain name; the task page says the directory is a demo.
  const a: Row | undefined = full && { ...full, counterparty_name: String(full.counterparty_name).replace(' (demo)', '') };
  const who = people.find((p) => p.id === t.person_id);
  const snoozed = a?.snoozed_until && new Date(a.snoozed_until) > new Date();
  const group = t.status === 'done' ? 'done'
    : t.status === 'stopped' || a?.state === 'stopped' ? 'stopped'
    : (a?.state === 'awaiting_approval' || a?.state === 'needs_family' || (!a && choosable(t))) && !snoozed ? 'needs_you'
    : snoozed ? 'later' : 'in_progress';
  const note = !a ? (t.due_by ? `Choose a time · due by ${spoken(new Date(`${t.due_by}T12:00:00+03:00`)).split(',')[0]}` : 'Choose a time')
    : a.state === 'awaiting_approval' ? a.purpose
    : a.state === 'failed' ? (problems[a.result?.problem] ?? 'Not sent. Nothing was shared.')
    : a.state === 'confirmed' && a.kind === 'preapproval' ? `Approved by ${a.counterparty_name}`
    : a.state === 'confirmed' && a.kind === 'repeat' ? `On: ${a.payload.pack}, up to ${qar(a.payload.price_limit)}`
    : a.state === 'needs_family' && a.result?.problem === 'letter_needed' ? `${a.counterparty_name} needs the doctor’s letter`
    : a.state === 'confirmed' && a.kind === 'cancel' ? `Cancelled with ${a.counterparty_name}`
    : a.state === 'confirmed' && a.kind === 'order' && a.result?.delivery_from ? `Ordered · comes ${spoken(new Date(a.result.delivery_from))}`
    : a.state === 'confirmed' && a.kind === 'change' ? `Moved to ${spoken(new Date(a.result.starts_at))} · ${a.counterparty_name}`
    : a.state === 'needs_family' ? (a.result?.offers ? 'The clinic offered times. Choose one.' : 'That time was taken. Choose another.')
    : a.state === 'approved' && a.kind === 'call' ? `Usra calls ${a.counterparty_name} ${a.scheduled_for ? spoken(a.scheduled_for) : 'soon'}`
    : a.state === 'stopped' ? 'You stopped this. Nothing more is sent.'
    : a.state === 'declined' ? 'You said no. Nothing was sent.'
    : a.state === 'waiting_reply' ? `Waiting for ${a.counterparty_name}`
    : a.state === 'confirmed' && a.result?.starts_at ? `Booked · ${a.counterparty_name}, ${spoken(new Date(a.result.starts_at))}`
    : a.counterparty_name;
  return {
    id: t.id, kind: t.kind, title: t.title, personId: t.person_id, personName: who?.name ?? '', group, note,
    channel: a ? channelOf(a) : 'Online booking', counterparty: a?.counterparty_name ?? null,
    question: a?.state === 'awaiting_approval' ? a.purpose : null, updatedAt: t.updated_at,
  };
}

export async function latestActions(db: Db, taskIds: string[]) {
  const rows = (await db.query(
    `SELECT DISTINCT ON (a.task_id) a.*, c.name AS counterparty_name FROM usra.actions a
     JOIN usra.counterparties c ON c.id = a.counterparty_id
     WHERE a.task_id = ANY($1) ORDER BY a.task_id, (a.state = 'declined' OR a.result ? 'replaced_by'), a.created_at DESC`, [taskIds])).rows;
  return new Map(rows.map((r) => [r.task_id, r]));
}

/** AP / US6: everything Usra is doing, by what it needs from you. */
taskRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  await asAgent(userId, (db) => runDue(db, userId));
  return c.json(await asUser(userId, async (db) => {
    const people = await listPeople(db, userId);
    const tasks = (await db.query(`SELECT * FROM usra.tasks WHERE updated_at > now() - interval '14 days' OR status IN ('open', 'waiting') ORDER BY updated_at DESC LIMIT 50`)).rows;
    const actions = await latestActions(db, tasks.map((t) => t.id));
    const deliveries = (await db.query(
      `SELECT d.*, c.name AS counterparty_name FROM usra.deliveries d JOIN usra.counterparties c ON c.id = d.counterparty_id
       WHERE d.window_end > now() - interval '2 days' ORDER BY d.window_start`)).rows;
    // AP9: finished or stuck in the last week, and not seen yet by this person.
    const seen = new Map((await db.query(`SELECT task_id, seen_at FROM usra.task_news_seen WHERE task_id = ANY($1)`, [tasks.map((t) => t.id)])).rows.map((x) => [x.task_id, x.seen_at as Date]));
    const news = tasks.flatMap((t) => {
      const a = actions.get(t.id), at = seen.get(t.id);
      if ((at && at >= t.updated_at) || t.updated_at < new Date(Date.now() - 7 * 86400_000)) return [];
      const kind = t.status === 'done' ? 'finished' as const : a && ['needs_family', 'failed'].includes(a.state) ? 'stuck' as const : null;
      if (!kind) return [];
      const { id, title, personId, personName, note, group } = summary(t, a, people);
      return [{ taskId: id, kind, title, personId, personName, note, group }];
    });
    return {
      news,
      tasks: tasks.map((t) => summary(t, actions.get(t.id), people)),
      deliveries: deliveries.map((d) => deliveryOut(d, people)),
    };
  }));
});

function deliveryOut(d: Row, people: Person[]) {
  const status = deliveryStatus(d as Parameters<typeof deliveryStatus>[0]);
  const steps = ['ordered', 'packed', 'on_the_way', 'delivered'];
  return {
    id: d.id, personId: d.person_id, personName: people.find((p) => p.id === d.person_id)?.name ?? '',
    title: d.title, from: d.counterparty_name, orderRef: d.order_ref, to: d.address_label,
    window: `${spoken(d.window_start)} to ${spoken(d.window_end).split(', ')[1]}`, windowStart: d.window_start, windowEnd: d.window_end,
    status: status.step, statusText: status.text, steps: steps.map((s, i) => ({ id: s, done: steps.indexOf(status.step) >= i })),
  };
}

/** AP9: this person has seen where the task stands. It comes back if something new happens. */
taskRoutes.post('/:id/seen', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  await asUser(userId, async (db) => {
    const r = await db.query(
      `INSERT INTO usra.task_news_seen (household_id, task_id, user_id) SELECT household_id, id, $2 FROM usra.tasks WHERE id = $1
       ON CONFLICT (user_id, task_id) DO UPDATE SET seen_at = now()`, [id, userId]);
    if (!r.rowCount) throw notFound();
  });
  return c.json({ ok: true });
});

/** BK1–BK2: start booking something for a person, usually from a recommendation in a document. */
taskRoutes.post('/booking', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ personId: uuid, need: z.string().trim().min(2).max(120).optional(), eventId: uuid.optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Say who it is for and what to book.');
  return c.json({ id: await requestBooking(userId, parsed.data) }, 201);
});

/** Starts a booking, or finds the one already under way. Nothing is booked until the family chooses a time and approves it. */
export async function requestBooking(userId: string, wanted: { personId: string; need?: string; eventId?: string }): Promise<string> {
  const { personId, eventId } = wanted;
  const id = await asUser(userId, async (db) => {
    const person = (await listPeople(db, userId)).find((p) => p.id === personId);
    if (!person || !can(person, 'request_actions')) throw bad(`You can’t ask Usra to book for ${person?.name ?? 'them'}.`);
    let need = wanted.need;
    let dueBy: string | null = null;
    if (eventId) {
      const e = (await db.query(`SELECT title, starts_at FROM usra.timeline_events WHERE id = $1 AND person_id = $2`, [eventId, personId])).rows[0];
      if (!e) throw notFound();
      need ??= e.title.replace(/\s*\(recommended\)$/i, '');
      dueBy = localDate(e.starts_at, TZ);
      const open = (await db.query(`SELECT id FROM usra.tasks WHERE source_event_id = $1 AND kind = 'booking' AND status IN ('open', 'waiting')`, [eventId])).rows[0];
      if (open) return open.id as string;
    }
    if (!need) throw bad('Say what to book.');
    // Asking twice (a second tap, or the same need from another screen) opens the request already under way.
    const same = (await db.query(
      `SELECT id FROM usra.tasks WHERE person_id = $1 AND kind = 'booking' AND status IN ('open', 'waiting') AND lower(need) = lower($2)
       ORDER BY created_at LIMIT 1`, [personId, need])).rows[0];
    if (same) return same.id as string;
    const row = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, due_by, source_event_id, created_by_user_id)
       VALUES ($1, $2, 'booking', $3, $4, $5, $6, $7, $8) RETURNING id`,
      [person.householdId, personId, `${need} for ${person.name}`, need, /dent|teeth|tooth/i.test(need) ? 'dentist' : 'clinic', dueBy, eventId ?? null, userId])).rows[0];
    await db.query(`INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
                    VALUES ($1, 'user', $2, $3, 'task.started', 'task', $4)`, [person.householdId, userId, personId, row.id]);
    return row.id as string;
  });
  // The booking agent (LangGraph) takes it from here: it finds options and waits for the family's choice.
  if (!(await waitingFor(id))) await startBooking(id, userId);
  return id;
}

/** IC5: ask the insurer to approve a treatment. The first request is drafted and waits for an OK. */
taskRoutes.post('/preapproval', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ personId: uuid, treatment: z.string().trim().min(3).max(120) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Say what needs the insurer’s approval.');
  const { personId, treatment } = parsed.data;
  const made = await asUser(userId, async (db) => {
    const person = (await listPeople(db, userId)).find((p) => p.id === personId);
    if (!person || !can(person, 'request_actions')) throw bad(`You can’t ask Usra to do this for ${person?.name ?? 'them'}.`);
    const draft = await personForDraft(db, personId);
    const insurer = await insurerOf(db, draft.card?.insurer_name);
    if (!insurer) throw bad(draft.card ? `Usra can’t send requests to ${draft.card.insurer_name} yet.` : `Add ${person.name}’s insurance card first.`);
    const same = (await db.query(
      `SELECT id FROM usra.tasks WHERE person_id = $1 AND kind = 'preapproval' AND status IN ('open', 'waiting') AND lower(need) = lower($2) LIMIT 1`, [personId, treatment])).rows[0];
    if (same) return { id: same.id as string };
    const task = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, created_by_user_id) VALUES ($1, $2, 'preapproval', $3, $4, 'insurer', $5)
       RETURNING id, household_id, person_id, need`, [person.householdId, personId, `Insurance approval: ${treatment} for ${person.name}`, treatment, userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId, action: 'task.started', type: 'task', id: task.id });
    return { id: task.id as string, task, draft, insurer };
  });
  if (made.task) await asAgent(userId, (db) => draftPreapproval(db, made.task, made.draft!, made.insurer!));
  return c.json({ id: made.id }, 201);
});

/** IC5: the family chose which letter to send. That is a new request with its own OK. */
taskRoutes.post('/:id/letter', async (c) => {
  const userId = c.get('userId'), id = c.req.param('id');
  const parsed = z.object({ documentId: uuid }).safeParse(await c.req.json().catch(() => null));
  if (!uuid.safeParse(id).success) throw notFound();
  if (!parsed.success) throw bad('Choose a document.');
  const ready = await asUser(userId, async (db) => {
    const t = (await db.query(`SELECT * FROM usra.tasks WHERE id = $1 AND kind = 'preapproval' AND status = 'open'`, [id])).rows[0];
    const person = t && (await listPeople(db, userId)).find((p) => p.id === t.person_id);
    if (!t || !can(person, 'request_actions')) throw notFound();
    const asked = (await db.query(`SELECT result->>'reference' AS reference FROM usra.actions WHERE task_id = $1 AND kind = 'preapproval' AND result->>'problem' = 'letter_needed' ORDER BY created_at DESC LIMIT 1`, [id])).rows[0];
    if (!asked) throw bad('The insurer hasn’t asked for a letter.');
    const letter = (await db.query(`SELECT id, title FROM usra.inbox_items WHERE id = $1 AND person_id = $2 AND status = 'filed'`, [parsed.data.documentId, t.person_id])).rows[0];
    if (!letter) throw bad('File that document first, then choose it here.');
    const draft = await personForDraft(db, t.person_id), insurer = await insurerOf(db, draft.card?.insurer_name);
    if (!insurer) throw bad('The insurance card has changed. Start a new request.');
    return { t, draft, insurer, letter: { id: letter.id as string, title: (letter.title ?? 'Document') as string }, reference: asked.reference as string };
  });
  const actionId = await asAgent(userId, (db) => draftPreapproval(db, ready.t, ready.draft, ready.insurer, { letter: ready.letter, reference: ready.reference }));
  return c.json({ actionId });
});

/** OP1: ask a person at Usra to help with a stuck task, or take that back. */
taskRoutes.post('/:id/help', async (c) => {
  const userId = c.get('userId'), id = c.req.param('id');
  const parsed = z.object({ note: z.string().trim().min(1).max(500).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!uuid.safeParse(id).success) throw notFound();
  if (!parsed.success) throw bad('Keep the note under 500 letters.');
  await asUser(userId, async (db) => {
    const t = (await db.query(`SELECT household_id, person_id FROM usra.tasks WHERE id = $1 AND status IN ('open', 'waiting')`, [id])).rows[0];
    const person = t && (await listPeople(db, userId)).find((p) => p.id === t.person_id);
    if (!t || !can(person, 'request_actions')) throw notFound();
    const added = await db.query(
      `INSERT INTO usra.task_handovers (household_id, person_id, task_id, note, asked_by_user_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [t.household_id, t.person_id, id, parsed.data.note ?? null, userId]);
    if (added.rowCount) await logged(db, { householdId: t.household_id, userId, personId: t.person_id, action: 'task.help_asked', type: 'task', id });
  });
  return c.json({ ok: true }, 201);
});
taskRoutes.delete('/:id/help', async (c) => {
  const userId = c.get('userId'), id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  await asUser(userId, async (db) => {
    const r = (await db.query(`UPDATE usra.task_handovers SET closed_at = now() WHERE task_id = $1 AND closed_at IS NULL RETURNING household_id, person_id`, [id])).rows[0];
    if (r) await logged(db, { householdId: r.household_id, userId, personId: r.person_id, action: 'task.help_ended', type: 'task', id });
  });
  return c.json({ ok: true });
});

/** One task: options to choose from, the step waiting for an OK, and the whole exchange (AP4). */
taskRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  await asAgent(userId, (db) => runDue(db, userId));
  return c.json(await asUser(userId, async (db) => {
    const people = await listPeople(db, userId);
    const t = (await db.query(`SELECT * FROM usra.tasks WHERE id = $1`, [id])).rows[0];
    if (!t) throw notFound();
    const person = people.find((p) => p.id === t.person_id)!;
    const actions = (await db.query(
      `SELECT a.*, c.name AS counterparty_name FROM usra.actions a JOIN usra.counterparties c ON c.id = a.counterparty_id
       WHERE a.task_id = $1 ORDER BY a.created_at`, [id])).rows;
    const current = [...actions].reverse().find((a) => a.state !== 'declined' && !a.result.replaced_by) ?? actions.at(-1);
    const turns = (await db.query(
      `SELECT t.action_id, t.direction, t.content, t.created_at, a.channel, a.kind, c.name AS counterparty_name
       FROM usra.conversation_turns t JOIN usra.actions a ON a.id = t.action_id JOIN usra.counterparties c ON c.id = a.counterparty_id
       WHERE a.task_id = $1 ORDER BY t.id`, [id])).rows;
    const approvals = (await db.query(
      `SELECT p.action_id, p.decision, p.created_at, u.display_name FROM usra.approvals p JOIN usra.users u ON u.id = p.approved_by_user_id
       WHERE p.action_id = ANY($1) ORDER BY p.created_at`, [actions.map((a) => a.id)])).rows;
    const asking = current?.kind === 'preapproval' && (current.state === 'needs_family' || (current.state === 'awaiting_approval' && current.payload.letter));
    const help = (await db.query(`SELECT asked_at, claimed_at FROM usra.task_handovers WHERE task_id = $1 AND closed_at IS NULL`, [id])).rows[0];
    const choosing = choosable(t) && t.status === 'open' && (!current || current.state === 'needs_family');
    // BK5: a booking moves within the clinic that has it.
    const booking = ['change', 'cancel'].includes(t.kind) && t.source_event_id ? await bookingBehind(db, t.source_event_id) : null;
    const moving = booking ? (await db.query(`SELECT starts_at FROM usra.timeline_events WHERE id = $1`, [t.source_event_id])).rows[0]?.starts_at ?? null : null;
    const options = choosing ? await findOptions(db, userId, t, people, booking && t.kind === 'change' ? { counterpartyId: booking.counterparty_id, eventId: t.source_event_id } : undefined) : null;
    return {
      ...summary(t, current, people),
      need: t.need, dueBy: t.due_by, sourceEventId: t.source_event_id,
      canRequest: can(person, 'request_actions'), canApprove: can(person, 'approve_actions'),
      options, movingFrom: moving,
      // IC5: what could be sent when the insurer asks for the doctor's letter. The family chooses.
      letters: asking ? await lettersFor(db, t.person_id, t.need) : null,
      // OP1: a person at Usra can help with a task that is stuck.
      help: help ? { askedAt: help.asked_at, started: !!help.claimed_at } : null,
      canAskHelp: !help && can(person, 'request_actions') && !!current && ['open', 'waiting'].includes(t.status) && ['needs_family', 'failed'].includes(current.state),
      action: current && {
        id: current.id, kind: current.kind, state: current.state, channel: channelOf(current), counterparty: current.counterparty_name,
        purpose: current.purpose, discloses: current.discloses as string[],
        // AP1: the app sends this back with the OK, so the yes covers exactly what was shown.
        payloadSha256: Buffer.from(current.payload_sha256).toString('hex'),
        startsAt: current.payload.starts_at ?? null, scheduledFor: current.scheduled_for,
        snoozed: !!current.snoozed_until && new Date(current.snoozed_until) > new Date(),
        result: { reference: current.result.reference ?? null, eventId: current.result.event_id ?? null, offers: current.result.offers ?? null, problem: current.result.problem ?? null,
          deliveryFrom: current.result.delivery_from ?? null, validUntil: current.result.valid_until ?? null, yourPart: current.result.your_part ?? null, nextOn: current.result.next_on ?? null },
        price: current.payload.price != null ? (typeof current.payload.price === 'number' ? qar(current.payload.price) : current.payload.price) : null,
        priceLimit: current.payload.price_limit != null ? qar(current.payload.price_limit) : null, letter: current.payload.letter?.title ?? null, automatic: !!current.payload.standing_order_id && !current.payload.agreed,
        // AP6: what the clinic changed since the last yes, side by side.
        changes: current.payload.agreed?.changes ?? null, from: current.payload.from ?? null, item: current.payload.item ?? null, pack: current.payload.pack ?? null,
        notSentToClinic: current.kind === 'book' && current.payload.price ? `No payment by Usra. You pay ${current.payload.price} at the clinic.`
          : current.kind === 'book' ? 'No payment. The clinic confirms any co-pay at check-in.'
          : current.kind === 'change' ? 'The old time stays booked unless the clinic confirms the new one.'
          : current.kind === 'cancel' ? 'No payment. The calendar entry goes only once the clinic confirms.'
          : current.kind === 'preapproval' ? 'No payment, and nothing is booked. This only asks the insurer.'
          : current.kind === 'repeat' ? 'No payment by Usra. If the price goes over your limit or the pack changes, Usra asks you first.'
          : current.kind === 'order' ? 'No payment by Usra. You pay the courier. The dose and the pack stay as they are.' : current.kind === 'send_card' ? 'Nothing else from your record. No payment: Usra asks before ordering.' : 'Nothing is booked until you say yes.',
      },
      exchange: turns.map((x) => ({ direction: x.direction, text: x.content, at: x.created_at, channel: channelOf(x), with: x.counterparty_name })),
      decisions: approvals.map((p) => ({ decision: p.decision, by: p.display_name, at: p.created_at })),
    };
  }));
});

/** BK2: choose a place and time. The Navigator drafts the booking; nothing is sent yet. */
taskRoutes.post('/:id/choose', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const parsed = z.object({ slotId: uuid }).safeParse(await c.req.json().catch(() => null));
  if (!uuid.safeParse(id).success || !parsed.success) throw bad('Choose a time first.');
  const { t, person } = await asUser(userId, async (db) => {
    const t = (await db.query(`SELECT * FROM usra.tasks WHERE id = $1 AND kind IN ('booking', 'change') AND status = 'open'`, [id])).rows[0];
    if (!t) throw notFound();
    const who = (await listPeople(db, userId)).find((p) => p.id === t.person_id);
    if (!can(who, 'request_actions')) throw notFound();
    return { t, person: await personForDraft(db, t.person_id) };
  });
  if (t.kind === 'change') {
    const moved = await asAgent(userId, async (db) => {
      const booking = await bookingBehind(db, t.source_event_id);
      return booking && draftBookingChange(db, t, booking, person.display_name, parsed.data.slotId);
    });
    if (!moved) throw bad('That time has just been taken. Choose another.');
    return c.json({ actionId: moved });
  }
  // The agent is waiting for a choice (or for an OK, and the family picked another time instead).
  const pause = await waitingFor(id);
  if (pause) {
    const { slotId } = parsed.data;
    const run = await resumeBooking(id, pause.step === 'choose' ? { slotId } : { decision: 'change', slotId });
    if (run.pause?.step === 'approve') return c.json({ actionId: run.pause.actionId });
    throw bad('That time has just been taken. Choose another.');
  }
  const actionId = await asAgent(userId, (db) => draftBooking(db, t, parsed.data.slotId, person));
  if (!actionId) throw bad('That time has just been taken. Choose another.');
  return c.json({ actionId });
});

const actionOr404 = async (db: Db, id: string) => {
  if (!uuid.safeParse(id).success) throw notFound();
  const a = (await db.query(`SELECT * FROM usra.actions WHERE id = $1`, [id])).rows[0];
  if (!a) throw notFound();
  return a;
};

/** AP2–AP3: yes (after press and hold), no, or later. A yes covers only the payload the person saw. */
export type Decision = 'approve' | 'decline' | 'later';
taskRoutes.post('/actions/:id/decide', async (c) => {
  const parsed = z.object({ decision: z.enum(['approve', 'decline', 'later']), payloadSha256: z.string().regex(/^[0-9a-f]{64}$/) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Something is missing. Try again.');
  await decideAction(c.get('userId'), c.req.param('id'), parsed.data.decision, parsed.data.payloadSha256);
  return c.json({ ok: true });
});

/** Also used by the simple page (routes/simple-page.ts), so both follow the same rules. */
export async function decideAction(userId: string, id: string, decision: Decision, payloadSha256: string, via?: 'simple page') {
  const taskId = await asUser(userId, async (db) => {
    const a = await actionOr404(db, id);
    const person = (await listPeople(db, userId)).find((p) => p.id === a.person_id);
    if (!can(person, 'approve_actions')) throw bad(`Only ${person?.name ?? 'they'} or someone they chose can approve this.`);
    if (a.state !== 'awaiting_approval') throw bad('This has already been answered.');
    if (Buffer.from(a.payload_sha256).toString('hex') !== payloadSha256) throw bad('This changed since you opened it. Look at it again before you answer.');
    if (decision === 'later') {
      await db.query(`UPDATE usra.actions SET snoozed_until = now() + interval '1 day' WHERE id = $1`, [id]);
    } else {
      await db.query(
        `INSERT INTO usra.approvals (household_id, person_id, action_id, payload_sha256, decision, discloses, approved_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [a.household_id, a.person_id, id, a.payload_sha256, decision === 'approve' ? 'approved' : 'declined', a.discloses, userId]);
      await db.query(`UPDATE usra.actions SET state = $2, snoozed_until = NULL WHERE id = $1`, [id, decision === 'approve' ? 'approved' : 'declined']);
      if (decision === 'decline') await db.query(`UPDATE usra.tasks SET status = 'stopped', updated_at = now() WHERE id = $1`, [a.task_id]);
    }
    await db.query(`INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id, details)
                    VALUES ($1, 'user', $2, $3, $4, 'action', $5, $6)`,
      [a.household_id, userId, a.person_id, `action.${decision === 'approve' ? 'approved' : decision === 'decline' ? 'declined' : 'snoozed'}`, id, { payload_sha256: payloadSha256, discloses: a.discloses, ...(via ? { via } : {}) }]);
    return a.task_id as string | null;
  });
  // The approval is saved above, bound to the payload. Now the booking agent, if it is waiting for
  // this OK, carries on (book, or stop); otherwise the step runs directly.
  const pause = taskId && decision !== 'later' ? await waitingFor(taskId) : null;
  if (taskId && pause?.step === 'approve' && pause.actionId === id) {
    await resumeBooking(taskId, { decision: decision === 'approve' ? 'approve' : 'decline', by: userId });
    return;
  }
  if (decision === 'approve') await asAgent(userId, (db) => execute(db, userId, id));
}

/** AP5: stop a call before it happens, or let it go ahead again. */
taskRoutes.post('/actions/:id/stop', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const taskId = await asUser(userId, async (db) => {
    const a = await actionOr404(db, id);
    if (!['approved', 'awaiting_approval', 'waiting_reply'].includes(a.state)) throw bad('This can’t be stopped now.');
    await db.query(`UPDATE usra.actions SET state = 'stopped' WHERE id = $1`, [id]);
    await db.query(`UPDATE usra.tasks SET status = 'stopped', updated_at = now() WHERE id = $1`, [a.task_id]);
    await db.query(`INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
                    VALUES ($1, 'user', $2, $3, 'action.stopped', 'action', $4)`, [a.household_id, userId, a.person_id, id]);
  });
  await asAgent(userId, async (db) => {
    const a = await actionOr404(db, id);
    await db.query(`INSERT INTO usra.conversation_turns (household_id, action_id, direction, content) VALUES ($1, $2, 'note', 'You stopped this. Nothing more was sent.')`, [a.household_id, id]);
  });
  return c.json({ ok: true });
});

taskRoutes.post('/actions/:id/resume', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const taskId = await asUser(userId, async (db) => {
    const a = await actionOr404(db, id);
    if (a.state !== 'stopped') throw bad('This isn’t stopped.');
    const approved = (await db.query(`SELECT 1 FROM usra.approvals WHERE action_id = $1 AND payload_sha256 = $2 AND decision = 'approved'`, [id, a.payload_sha256])).rowCount;
    await db.query(`UPDATE usra.actions SET state = $2 WHERE id = $1`, [id, approved ? 'approved' : 'awaiting_approval']);
    await db.query(`UPDATE usra.tasks SET status = $2, updated_at = now() WHERE id = $1`, [a.task_id, approved ? 'waiting' : 'open']);
  });
  return c.json({ ok: true });
});

/** A call set for later can be made now; it still needs its approval. */
taskRoutes.post('/actions/:id/now', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const taskId = await asUser(userId, async (db) => {
    const a = await actionOr404(db, id);
    if (a.kind !== 'call' || a.state !== 'approved') throw bad('Only a planned call can be made now.');
    await db.query(`UPDATE usra.actions SET scheduled_for = now() WHERE id = $1`, [id]);
  });
  await asAgent(userId, (db) => execute(db, userId, id));
  return c.json({ ok: true });
});

/** After a call: choose one of the times the clinic offered. It becomes a booking that needs an OK. */
taskRoutes.post('/actions/:id/pick', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ offer: z.string().max(40) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Choose a time.');
  const name = await asUser(userId, async (db) => {
    const a = await actionOr404(db, c.req.param('id'));
    const who = (await listPeople(db, userId)).find((p) => p.id === a.person_id);
    if (!can(who, 'request_actions')) throw notFound();
    return who!.name;
  });
  const next = await asAgent(userId, (db) => draftFromOffer(db, c.req.param('id'), parsed.data.offer, name));
  if (!next) throw bad('That time is no longer offered.');
  return c.json({ actionId: next });
});

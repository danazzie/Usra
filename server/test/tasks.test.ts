// Approvals, booking, calls and deliveries (milestone 5), against the local database and a running server.
// Resets the demo's tasks before and after (db/seed/demo_actions.sql). Clinics are fictional; nothing leaves the Mac.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { deliveryStatus } from '../src/agents/actions.ts';
import { config } from '../src/config.ts';

const BASE = process.env.USRA_URL ?? 'http://localhost:8787';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';

const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const tokens: Record<string, string> = {};
const as = (user: string) => async (path: string, json?: unknown) => {
  const r = await fetch(`${BASE}${path}`, {
    method: json ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${tokens[user]}`, ...(json ? { 'content-type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const sara = as(SARA);
const mama = as(MAMA_USER);
const reset = () => execFileSync('bash', [new URL('../../scripts/db.sh', import.meta.url).pathname, 'psql'], {
  input: readFileSync(new URL('../../db/seed/demo_actions.sql', import.meta.url)), stdio: ['pipe', 'ignore', 'inherit'],
});
const taskOf = async (title: RegExp) => (await sara('/tasks')).body.tasks.find((t: any) => title.test(t.title));

before(async () => {
  reset();
  for (const user of [SARA, MAMA_USER]) {
    tokens[user] = randomBytes(32).toString('base64url');
    await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(tokens[user]).digest(), user]);
  }
});
after(async () => {
  for (const t of Object.values(tokens)) await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(t).digest()]);
  await admin.end();
  reset();
  // demo_actions.sql clears every task and delivery; put the later entries back.
  for (const file of ['demo_more', 'demo_stories', 'demo_agent_stories']) execFileSync('bash', [new URL('../../scripts/db.sh', import.meta.url).pathname, 'psql'], {
    input: readFileSync(new URL(`../../db/seed/${file}.sql`, import.meta.url)), stdio: ['pipe', 'ignore', 'inherit'],
  });
});

test('BK2–BK4, AP1–AP2: compare dentists, approve the exact booking, and it lands in the calendar', async () => {
  const dental = await taskOf(/Dental check-up for Omar/);
  assert.equal(dental.group, 'needs_you');
  const t = (await sara(`/tasks/${dental.id}`)).body;
  const options = t.options.options;
  assert.ok(options.length >= 2 && options.length <= 3);
  assert.equal(options[0].network.status, 'listed', 'places the plan lists come first');
  const firstNotListed = options.findIndex((o: any) => o.network.status === 'not_listed');
  if (firstNotListed >= 0) assert.ok(options.slice(0, firstNotListed).every((o: any) => o.network.status === 'listed'));
  assert.ok(options[0].best && !options[0].best.clash, 'the suggested time fits the week');

  const chosen = await sara(`/tasks/${dental.id}/choose`, { slotId: options[0].best.id });
  assert.equal(chosen.status, 200);
  const draft = (await sara(`/tasks/${dental.id}`)).body;
  const a = draft.action;
  assert.equal(a.state, 'awaiting_approval');
  // AP1: the card says what goes, to whom, and why. The full member number is never shown in the app.
  assert.ok(a.discloses.some((d: string) => /Omar’s name and date of birth/.test(d)));
  assert.ok(a.discloses.some((d: string) => /ending 20$/.test(d)));
  assert.ok(!JSON.stringify(draft).includes('4471'));

  // A yes covers only what was shown.
  const stale = await sara(`/tasks/actions/${a.id}/decide`, { decision: 'approve', payloadSha256: '0'.repeat(64) });
  assert.equal(stale.status, 400);
  assert.equal((await sara(`/tasks/actions/${a.id}/decide`, { decision: 'approve', payloadSha256: a.payloadSha256 })).status, 200);

  const done = (await sara(`/tasks/${dental.id}`)).body;
  assert.equal(done.group, 'done');
  assert.equal(done.action.state, 'confirmed');
  assert.match(done.action.result.reference, /^PKD-\d{4}$/);
  assert.deepEqual(done.exchange.map((x: any) => x.direction), ['out', 'in']);
  assert.equal(done.decisions[0].decision, 'approved');

  const event = (await admin.query(`SELECT person_id, status, location FROM usra.timeline_events WHERE id = $1`, [done.action.result.eventId])).rows[0];
  assert.deepEqual(event, { person_id: OMAR, status: 'scheduled', location: 'Pearl Kids Dental (demo)' });
  const reminder = (await admin.query(`SELECT status FROM usra.timeline_events WHERE id = $1`, [done.sourceEventId])).rows[0];
  assert.equal(reminder.status, 'done', 'the recommendation is closed by the booking');
  const slot = (await admin.query(`SELECT taken_at FROM usra.counterparty_slots WHERE id = $1`, [options[0].best.id])).rows[0];
  assert.ok(slot.taken_at);

  // Changing an approved payload is refused by the database itself.
  await assert.rejects(admin.query(`UPDATE usra.actions SET payload = payload || '{"x": 1}' WHERE id = $1`, [a.id]), /violates foreign key/);
  // Each decision is in the audit log with the hash it covered.
  const audit = (await admin.query(`SELECT details FROM usra.audit_events WHERE action = 'action.approved' AND object_id = $1`, [a.id])).rows;
  assert.equal(audit[0].details.payload_sha256, a.payloadSha256);
});

test('AP3: later keeps the question; no sends nothing', async () => {
  const lenses = await taskOf(/Contact lenses/);
  const t = (await sara(`/tasks/${lenses.id}`)).body;
  const turns = t.exchange.length;
  assert.equal((await sara(`/tasks/actions/${t.action.id}/decide`, { decision: 'later', payloadSha256: t.action.payloadSha256 })).status, 200);
  assert.equal((await taskOf(/Contact lenses/)).group, 'later');

  assert.equal((await sara(`/tasks/actions/${t.action.id}/decide`, { decision: 'decline', payloadSha256: t.action.payloadSha256 })).status, 200);
  const after = (await sara(`/tasks/${lenses.id}`)).body;
  assert.equal(after.group, 'stopped');
  assert.equal(after.action.state, 'declined');
  assert.equal(after.exchange.length, turns, 'nothing was sent');
  assert.equal((await sara(`/tasks/actions/${t.action.id}/decide`, { decision: 'approve', payloadSha256: t.action.payloadSha256 })).status, 400);
});

test('AP5: a stopped call is never made; the clinic’s times need their own OK', async () => {
  const hearing = await taskOf(/Hearing aid service/);
  const call = (await sara(`/tasks/${hearing.id}`)).body.action;
  assert.equal(call.state, 'approved');
  assert.equal((await sara(`/tasks/actions/${call.id}/stop`, {})).status, 200);
  // Even when its time comes, a stopped call stays stopped.
  await admin.query(`UPDATE usra.actions SET scheduled_for = now() - interval '1 minute' WHERE id = $1`, [call.id]);
  const stopped = (await sara(`/tasks/${hearing.id}`)).body;
  assert.equal(stopped.action.state, 'stopped');
  assert.ok(stopped.exchange.every((x: any) => x.direction !== 'out' || !/calling for/.test(x.text)));

  assert.equal((await sara(`/tasks/actions/${call.id}/resume`, {})).status, 200);
  const made = (await sara(`/tasks/${hearing.id}`)).body;   // its time has passed, so it runs on read
  assert.equal(made.action.state, 'needs_family');
  assert.equal(made.action.result.offers.length, 2);
  assert.ok(made.exchange.some((x: any) => x.direction === 'note' && /Nothing was booked/.test(x.text)));

  const picked = await sara(`/tasks/actions/${call.id}/pick`, { offer: made.action.result.offers[0] });
  assert.equal(picked.status, 200);
  const next = (await sara(`/tasks/${hearing.id}`)).body.action;
  assert.equal(next.id, picked.body.actionId);
  assert.equal(next.state, 'awaiting_approval');
  assert.equal((await sara(`/tasks/actions/${call.id}/pick`, { offer: '2030-01-01T06:00:00.000Z' })).status, 400);
});

test('Who can see and decide', async () => {
  const dental = await taskOf(/Dental check-up for Omar/);
  const lenses = await taskOf(/Contact lenses/);
  assert.equal((await mama(`/tasks/${dental.id}`)).status, 404, 'Mama has no access to Omar');
  assert.equal((await mama(`/tasks/${lenses.id}`)).status, 404, 'Sara’s tasks are private');
  const own = (await mama('/tasks')).body.tasks;
  assert.ok(own.some((t: any) => /Hearing aid service/.test(t.title)));
  assert.ok(own.every((t: any) => !/Dental|Contact lenses/.test(t.title)));
  assert.equal((await sara('/tasks/booking', { personId: OMAR })).status, 400, 'says what to book');
});

test('MS5: delivery tracking', async () => {
  const [d] = (await sara('/tasks')).body.deliveries;
  assert.equal(d.title, 'Amlodipine 5 mg, 30 tablets');
  assert.equal(d.to, 'Mama’s home');
  assert.equal(d.steps.length, 4);

  const now = new Date('2027-01-10T12:00:00+03:00');
  const at = (h: number) => new Date(now.getTime() + h * 3600_000);
  const order = { ordered_at: at(-20), delivered_at: null, problem: null };
  assert.equal(deliveryStatus({ ...order, window_start: at(10), window_end: at(12) }, now).step, 'ordered');
  assert.equal(deliveryStatus({ ...order, window_start: at(3), window_end: at(5) }, now).step, 'packed');
  assert.equal(deliveryStatus({ ...order, window_start: at(0.25), window_end: at(2) }, now).step, 'on_the_way');
  assert.equal(deliveryStatus({ ...order, window_start: at(-3), window_end: at(-1) }, now).step, 'delivered');
  assert.equal(deliveryStatus({ ...order, window_start: at(1), window_end: at(2), problem: 'The courier couldn’t reach Mama.' }, now).step, 'problem');
});

test('Booking agent (LangGraph): choose, change the time while it waits for the OK, approve; one booking', async () => {
  const made = await sara('/tasks/booking', { personId: OMAR, need: 'Eye test' });
  assert.equal(made.status, 201);
  const id = made.body.id;
  const slots = (await sara(`/tasks/${id}`)).body.options.options.flatMap((o: any) => o.slots);
  assert.ok(slots.length >= 2, 'the agent found times to choose from');

  // Pause 1 (choose) → draft → pause 2 (approve). Then another time: the loop back to draft.
  const first = await sara(`/tasks/${id}/choose`, { slotId: slots[0].id });
  assert.equal(first.status, 200);
  const second = await sara(`/tasks/${id}/choose`, { slotId: slots[1].id });
  assert.equal(second.status, 200);
  assert.notEqual(second.body.actionId, first.body.actionId);
  const declined = (await admin.query(`SELECT state FROM usra.actions WHERE id = $1`, [first.body.actionId])).rows[0];
  assert.equal(declined.state, 'declined', 'the first draft can no longer be approved');

  const a = (await sara(`/tasks/${id}`)).body.action;
  assert.equal(a.id, second.body.actionId);
  assert.equal(a.startsAt, slots[1].startsAt);
  assert.equal((await sara(`/tasks/actions/${a.id}/decide`, { decision: 'approve', payloadSha256: a.payloadSha256 })).status, 200);

  const done = (await sara(`/tasks/${id}`)).body;
  assert.equal(done.action.state, 'confirmed');
  assert.equal(done.group, 'done');
  const taken = (await admin.query(`SELECT id FROM usra.counterparty_slots WHERE id = ANY($1) AND taken_at IS NOT NULL`, [[slots[0].id, slots[1].id]])).rows;
  assert.deepEqual(taken.map((r) => r.id), [slots[1].id], 'only the approved time was booked');
});

test('Booking agent (LangGraph): no at the approval stops the task and sends nothing', async () => {
  const id = (await sara('/tasks/booking', { personId: OMAR, need: 'Dental check-up' })).body.id;
  const slot = (await sara(`/tasks/${id}`)).body.options.options[0].slots[0];
  const { actionId } = (await sara(`/tasks/${id}/choose`, { slotId: slot.id })).body;
  const a = (await sara(`/tasks/${id}`)).body.action;
  assert.equal(a.id, actionId);
  assert.equal((await sara(`/tasks/actions/${a.id}/decide`, { decision: 'decline', payloadSha256: a.payloadSha256 })).status, 200);
  const after = (await sara(`/tasks/${id}`)).body;
  assert.equal(after.group, 'stopped');
  assert.equal(after.exchange.length, 0, 'nothing was sent to the clinic');
  assert.equal((await admin.query(`SELECT taken_at FROM usra.counterparty_slots WHERE id = $1`, [slot.id])).rows[0].taken_at, null);
});

test('Asking twice to book the same thing opens the request already under way', async () => {
  const first = await sara('/tasks/booking', { personId: OMAR, need: 'Hearing test' });
  const again = await sara('/tasks/booking', { personId: OMAR, need: 'hearing test' });
  assert.equal(first.status, 201);
  assert.equal(again.body.id, first.body.id);
  const n = (await admin.query(`SELECT count(*)::int AS n FROM usra.tasks WHERE person_id = $1 AND lower(need) = 'hearing test'`, [OMAR])).rows[0].n;
  assert.equal(n, 1);
});

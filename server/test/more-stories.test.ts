// Ten more stories: change or cancel a booking, a clinic that answers differently, reorders, a summary for
// a doctor, what to bring, questions, a driver's pass, follow-ups, news on Today and who handled what.
// On a scratch database of its own, in fake mode: nothing here calls Claude or touches the demo.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

const DB = 'usra_more_stories_test';
process.env.USRA_DB = DB;
process.env.USRA_FAKE_CLAUDE = '1';
delete process.env.DATABASE_URL;
delete process.env.USRA_LIVE_CHAT;
delete process.env.OPENAI_API_KEY;
const { config } = await import('../src/config.ts');
const { app } = await import('../src/app.ts');
const { closeDb } = await import('../src/db.ts');

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const HH = '5a5a0000-0000-4000-8000-0000000000aa';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const MAMA = '5a5a0000-0000-4000-8000-0000000000b3';
const LAYLA = '5a5a0000-0000-4000-8000-0000000000b4';

const server = new pg.Client({ ...config.pg, database: 'postgres', user: 'postgres' });
let admin: pg.Pool;
const tokens: Record<string, string> = {};
const as = (user: string) => async (path: string, json?: unknown, method = json === undefined ? 'GET' : 'POST') => {
  const r = await app.request(path, {
    method, headers: { authorization: `Bearer ${tokens[user]}`, 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const sara = as(SARA), mama = as(MAMA_USER);
const one = async (sql: string, values: unknown[] = []) => (await admin.query(sql, values)).rows[0];
const eventOf = async (title: string) => (await one(`SELECT id FROM usra.timeline_events WHERE household_id = $1 AND title = $2 AND status = 'scheduled' ORDER BY starts_at DESC LIMIT 1`, [HH, title])).id as string;
const taskOf = async (title: string) => (await sara('/tasks')).body.tasks.find((t: any) => t.title === title);
const decide = async (who: typeof sara, taskId: string, decision: string) => {
  const a = (await who(`/tasks/${taskId}`)).body.action;
  return who(`/tasks/actions/${a.id}/decide`, { decision, payloadSha256: a.payloadSha256 });
};
const open = async (path: string) => { const r = await app.request(path); return { status: r.status, text: await r.text(), headers: r.headers }; };

before(async () => {
  await server.connect();
  await server.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  execFileSync('bash', [new URL('../../scripts/db.sh', import.meta.url).pathname, 'setup'], { env: { ...process.env, USRA_DB: DB }, stdio: ['ignore', 'ignore', 'inherit'] });
  admin = new pg.Pool({ ...config.pg, database: DB, user: 'postgres', max: 1 });
  for (const user of [SARA, MAMA_USER]) {
    tokens[user] = randomBytes(32).toString('base64url');
    await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(tokens[user]).digest(), user]);
  }
});
after(async () => {
  await closeDb();
  await admin?.end();
  await server.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.end();
});

test('AP9: finished and stuck tasks are news until they are opened', async () => {
  const news = (await sara('/tasks')).body.news;
  assert.equal(news.find((n: any) => n.title === 'Fasting blood test for Mama')?.kind, 'finished');
  const stuck = news.find((n: any) => n.title === 'Growth check for Layla');
  assert.equal(stuck?.kind, 'stuck');
  assert.ok(!news.some((n: any) => n.title === 'Skin check for Sara'), 'a request for an OK is not news: it is already at the top');
  assert.equal((await sara(`/tasks/${stuck.taskId}/seen`, {})).status, 200);
  assert.ok(!(await sara('/tasks')).body.news.some((n: any) => n.taskId === stuck.taskId));
  assert.ok((await mama('/tasks')).body.news.some((n: any) => n.title === 'Fasting blood test for Mama'), 'each person has their own news');
  assert.equal((await mama(`/tasks/${stuck.taskId}/seen`, {})).status, 404, 'Mama can’t see Layla’s tasks');
  await admin.query(`UPDATE usra.tasks SET updated_at = clock_timestamp() WHERE id = $1`, [stuck.taskId]);
  assert.ok((await sara('/tasks')).body.news.some((n: any) => n.taskId === stuck.taskId), 'something new happened, so it is news again');
});

test('BK6: what to bring, in the clinic’s own words, and where it says so', async () => {
  const eyes = (await sara(`/events/${await eventOf('Eyesight check')}`)).body;
  assert.ok(eyes.bring.some((b: any) => /glasses/.test(b.text) && /reply/.test(b.from)));
  const skin = (await sara(`/events/${await eventOf('Skin review')}`)).body;
  const cream = skin.bring.find((b: any) => /moisturiser/i.test(b.text));
  assert.ok(cream?.documentId, 'from the letter, with a link to it');
  assert.deepEqual((await sara(`/events/${await eventOf('Asthma review')}`)).body.bring, [], 'nothing is made up');
});

test('BK5: moving a booking needs a yes, then the calendar and both clinic times follow', async () => {
  const id = await eventOf('Eyesight check');
  const was = await one(`SELECT starts_at FROM usra.timeline_events WHERE id = $1`, [id]);
  const made = await sara(`/events/${id}/booking`, { do: 'change' });
  assert.equal(made.status, 201);
  assert.equal((await sara(`/events/${id}/booking`, { do: 'change' })).body.id, made.body.id, 'asking twice opens the same task');
  const t = (await sara(`/tasks/${made.body.id}`)).body;
  assert.equal(t.options.options.length, 1, 'only the clinic that has the booking');
  const time = t.options.options[0].slots[0];
  assert.equal((await sara(`/tasks/${made.body.id}/choose`, { slotId: time.id })).status, 200);
  assert.deepEqual((await one(`SELECT starts_at FROM usra.timeline_events WHERE id = $1`, [id])), was, 'nothing moves before the yes');
  const task = (await sara(`/tasks/${made.body.id}`)).body;
  assert.equal(task.action.kind, 'change');
  assert.equal(new Date(task.action.from).getTime(), was.starts_at.getTime());
  assert.equal((await decide(sara, made.body.id, 'approve')).status, 200);
  const now = await one(`SELECT starts_at, status FROM usra.timeline_events WHERE id = $1`, [id]);
  assert.notEqual(now.starts_at.getTime(), was.starts_at.getTime());
  assert.equal((await one(`SELECT taken_at FROM usra.counterparty_slots WHERE counterparty_id = 'al-wakra-fhc' AND starts_at = $1`, [was.starts_at])).taken_at, null, 'the old time is free again');
  assert.ok((await one(`SELECT taken_at FROM usra.counterparty_slots WHERE counterparty_id = 'al-wakra-fhc' AND starts_at = $1`, [now.starts_at])).taken_at);
  assert.ok((await sara(`/events/${id}`)).body.bring.length, 'what to bring moves with it');
});

test('BK5: cancelling keeps the visit until the clinic has confirmed, and a no keeps it for good', async () => {
  const id = await eventOf('Eyesight check');
  const first = (await sara(`/events/${id}/booking`, { do: 'cancel' })).body.id;
  assert.equal((await decide(sara, first, 'decline')).status, 200);
  assert.equal((await one(`SELECT status FROM usra.timeline_events WHERE id = $1`, [id])).status, 'scheduled');
  const change = (await sara(`/events/${id}/booking`, { do: 'change' })).body.id;
  const second = (await sara(`/events/${id}/booking`, { do: 'cancel' })).body.id;
  assert.equal((await one(`SELECT status FROM usra.tasks WHERE id = $1`, [change])).status, 'stopped', 'only one of the two can be approved');
  // The booking moves behind Usra's back: the yes no longer fits, so nothing is sent.
  await admin.query(`UPDATE usra.timeline_events SET starts_at = starts_at + interval '1 minute' WHERE id = $1`, [id]);
  await decide(sara, second, 'approve');
  assert.equal((await one(`SELECT status FROM usra.timeline_events WHERE id = $1`, [id])).status, 'scheduled');
  assert.equal((await one(`SELECT result->>'problem' AS p FROM usra.actions WHERE task_id = $1`, [second])).p, 'booking_moved');
  const third = (await sara(`/events/${id}/booking`, { do: 'cancel' })).body.id;
  await decide(sara, third, 'approve');
  assert.equal((await one(`SELECT status FROM usra.timeline_events WHERE id = $1`, [id])).status, 'cancelled');
  assert.equal((await sara(`/events/${await eventOf('Asthma review')}/booking`, { do: 'cancel' })).status, 400, 'not booked by Usra');
});

test('AP6: when the clinic changes the time and price, nothing is booked without a new yes', async () => {
  const seeded = await taskOf('Skin check for Sara');
  const t = (await sara(`/tasks/${seeded.id}`)).body;
  assert.deepEqual(t.action.changes.map((c: any) => c.what), ['Time', 'Price']);

  // And from the start, through the booking agent.
  const id = (await sara('/tasks/booking', { personId: OMAR, need: 'Dental check-up at a dentist' })).body.id;
  const options = (await sara(`/tasks/${id}`)).body.options.options;
  const place = options.find((o: any) => o.counterpartyId === 'al-waab-smile');
  assert.ok(place, 'Al Waab is one of the options');
  await sara(`/tasks/${id}/choose`, { slotId: place.slots[0].id });
  const before = (await sara(`/tasks/${id}`)).body.action;
  await decide(sara, id, 'approve');
  const again = (await sara(`/tasks/${id}`)).body.action;
  assert.notEqual(again.id, before.id);
  assert.equal(again.state, 'awaiting_approval');
  assert.notEqual(again.payloadSha256, before.payloadSha256);
  assert.match(again.notSentToClinic, /QAR 150/);
  assert.equal((await one(`SELECT count(*)::int AS n FROM usra.timeline_events WHERE person_id = $1 AND location LIKE 'Al Waab%'`, [OMAR])).n, 0);
  assert.equal((await sara(`/tasks/actions/${before.id}/decide`, { decision: 'approve', payloadSha256: before.payloadSha256 })).status, 400, 'the first yes can’t be used again');
  await decide(sara, id, 'approve');
  const booked = await one(`SELECT starts_at FROM usra.timeline_events WHERE person_id = $1 AND location LIKE 'Al Waab%'`, [OMAR]);
  assert.equal(booked.starts_at.getTime(), new Date(place.slots[0].startsAt).getTime() + 15 * 60_000);
});

test('MS4: a reorder is prepared, and ordered only after a yes', async () => {
  const supply = await one(`SELECT id FROM usra.supplies WHERE person_id = $1 AND name LIKE 'Blue reliever%'`, [OMAR]);
  const made = await sara(`/people/${OMAR}/supplies/${supply.id}/reorder`, {});
  assert.equal(made.body.id, (await taskOf('Blue reliever inhaler for Omar')).id, 'the one already waiting');
  const coming = async () => (await one(`SELECT count(*)::int AS n FROM usra.deliveries WHERE supply_id = $1`, [supply.id])).n;
  assert.equal(await coming(), 0);
  await decide(sara, made.body.id, 'approve');
  assert.equal(await coming(), 1);
  assert.equal((await sara(`/people/${OMAR}/supplies/${supply.id}/reorder`, {})).status, 400, 'already on its way');
  const statin = await one(`SELECT id FROM usra.supplies WHERE person_id = $1 AND name LIKE 'Atorva%'`, [MAMA]);
  const fresh = (await mama(`/people/${MAMA}/supplies/${statin.id}/reorder`, {})).body.id;
  const action = (await mama(`/tasks/${fresh}`)).body.action;
  assert.equal(action.pack, '90 tablets');
  assert.equal((await mama(`/people/${OMAR}/supplies/${supply.id}/reorder`, {})).status, 400, 'Mama can see Omar, but can’t ask for him');
});

test('PR8: a doctor sees one page, as written, until the link is cancelled', async () => {
  const preview = (await mama(`/people/${MAMA}/summary`)).body;
  assert.ok(preview.sections.find((s: any) => s.title === 'Medicines').items.some((m: any) => /Amlodipine/.test(m.title)));
  assert.equal((await mama(`/people/${MAMA}/shares`, { documentIds: [], days: 7 })).status, 400);
  const made = await mama(`/people/${MAMA}/shares`, { summary: true, days: 7 });
  assert.equal(made.status, 201);
  const page = await open(made.body.path);
  assert.equal(page.status, 200);
  assert.match(page.text, /Health summary for Mama/);
  assert.match(page.text, /Amlodipine/);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const member = (await one(`SELECT member_number FROM usra.coverages WHERE person_id = $1`, [MAMA]))?.member_number;
  if (member) assert.ok(!page.text.includes(member), 'no insurance number');
  const list = (await mama(`/people/${MAMA}/shares`)).body.shares;
  const share = list.find((s: any) => s.id === made.body.id);
  assert.ok(share.summary && share.lastOpened);
  await mama(`/people/${MAMA}/shares/${made.body.id}`, undefined, 'DELETE');
  assert.equal((await open(made.body.path)).status, 404);
  assert.equal((await sara(`/people/${LAYLA}/summary`)).status, 200);
  assert.equal((await mama(`/people/${LAYLA}/summary`)).status, 404);
});

test('Questions for the doctor are saved with the visit, ticked off and removed', async () => {
  const id = await eventOf('Skin review');
  const q = await sara(`/events/${id}/questions`, { text: 'Can the soap make it worse?' });
  assert.equal(q.status, 201);
  assert.equal((await sara(`/events/${id}`)).body.questions.length, 3);
  await sara(`/events/${id}/questions/${q.body.id}`, { asked: true }, 'PATCH');
  assert.equal((await sara(`/events/${id}`)).body.questions.find((x: any) => x.id === q.body.id).asked, true);
  assert.equal((await mama(`/events/${id}/questions`, { text: 'x' })).status, 404);
  assert.equal((await sara(`/events/${id}/questions/${q.body.id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await sara(`/events/${id}/questions`, { text: '  ' })).status, 400);
});

test('A helper’s pass shows time, place and what to bring, and nothing about health', async () => {
  const id = await eventOf('Skin review');
  const made = await sara(`/events/${id}/passes`, { helper: 'Driver', bring: 'Her blue bag' });
  assert.equal(made.status, 201);
  const page = await open(made.body.path);
  assert.equal(page.status, 200);
  assert.match(page.text, /Please take Layla/);
  assert.match(page.text, /Her blue bag/);
  assert.match(page.text, /Al Nakheel/);
  assert.ok(!/skin|moisturiser|swimming/i.test(page.text), 'no title, letter or question');
  assert.ok((await sara(`/events/${id}`)).body.passes[0].lastOpened);
  await admin.query(`UPDATE usra.timeline_events SET status = 'cancelled' WHERE id = $1`, [id]);
  assert.match((await open(made.body.path)).text, /cancelled/);
  await admin.query(`UPDATE usra.timeline_events SET status = 'scheduled' WHERE id = $1`, [id]);
  await sara(`/events/${id}/passes/${made.body.id}`, undefined, 'DELETE');
  assert.equal((await open(made.body.path)).status, 404);
  assert.equal((await sara(`/events/${await eventOf('Swimming')}/passes`, { helper: 'Driver' })).status, 400, 'one visit, not a whole series');
  const over = (await sara(`/events/${id}/passes`, { helper: 'Driver' })).body.path;
  await admin.query(`UPDATE usra.timeline_events SET starts_at = now() - interval '5 hours', ends_at = now() - interval '4 hours' WHERE id = $1`, [id]);
  assert.equal((await open(over)).status, 404, 'it stops by itself after the trip');
});

test('After the visit: ticked follow-ups become bookings that still need a time and a yes', async () => {
  const doc = await one(`SELECT id FROM usra.inbox_items WHERE household_id = $1 AND person_id = $2 AND status = 'needs_review'`, [HH, LAYLA]);
  const item = (await sara(`/inbox/${doc.id}`)).body;
  assert.equal((await sara(`/inbox/${doc.id}/follow-ups`)).status, 404, 'not before it is filed');
  assert.equal((await sara(`/inbox/${doc.id}/file`, { choices: item.findings.map((f: any) => ({ id: f.id, keep: true })) })).status, 200);
  const list = (await sara(`/inbox/${doc.id}/follow-ups`)).body;
  const ready = list.items.filter((i: any) => i.state === 'ready');
  const later = list.items.find((i: any) => i.state === 'later');
  if (later) assert.equal((await sara(`/inbox/${doc.id}/follow-ups`, { eventIds: [later.eventId] })).status, 400);
  assert.ok(ready.length, JSON.stringify(list));
  const r = await sara(`/inbox/${doc.id}/follow-ups`, { eventIds: [ready[0].eventId] });
  assert.equal(r.status, 201);
  const task = (await sara(`/tasks/${r.body.taskIds[0]}`)).body;
  assert.ok(!task.action, 'nothing is sent or booked');
  assert.ok(task.options);
  assert.equal((await sara(`/inbox/${doc.id}/follow-ups`)).body.items.find((i: any) => i.eventId === ready[0].eventId).state, 'asked');
});

test('PR5: both people who help Mama see what is handled and by whom', async () => {
  const mine = (await sara(`/people/${MAMA}/handled`)).body;
  assert.ok(mine.helpers.length >= 2 && mine.helpers.includes('You'));
  assert.equal(mine.done.find((d: any) => d.title === 'Fasting blood test')?.by, 'You asked Usra and approved it');
  const hers = (await mama(`/people/${MAMA}/handled`)).body;
  assert.match(hers.done.find((d: any) => d.title === 'Fasting blood test').by, /^Sara asked Usra and approved it$/);
  assert.equal((await mama(`/people/${OMAR}/handled`)).status, 404);
});

// The pilot stories: sharing with a doctor, access, activity, adding things by hand, search, reminders
// and voice notes. The app runs inside this process in fake mode, so nothing here calls Claude or OpenAI.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

process.env.USRA_FAKE_CLAUDE = '1';
delete process.env.USRA_LIVE_CHAT;
delete process.env.OPENAI_API_KEY;
const { config } = await import('../src/config.ts');
const { app } = await import('../src/app.ts');
const { closeDb } = await import('../src/db.ts');
const { addDays } = await import('../src/dates.ts');
const { localDate } = await import('../src/routes/week.ts');
const { voiceSamples } = await import('../src/voice-notes.ts');

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const HOUSEHOLD = '5a5a0000-0000-4000-8000-0000000000aa';
const SARA_PERSON = '5a5a0000-0000-4000-8000-0000000000b1';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const MAMA = '5a5a0000-0000-4000-8000-0000000000b3';
const today = localDate(new Date(), 'Asia/Qatar');

const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const tokens: Record<string, string> = {};
const as = (user: string) => async (path: string, json?: unknown, method = json === undefined ? 'GET' : 'POST') => {
  const r = await app.request(path, {
    method, headers: { authorization: `Bearer ${tokens[user]}`, 'content-type': 'application/json' },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const sara = as(SARA);
const mama = as(MAMA_USER);
const cleanup: [string, string][] = [];
let grantsBefore: unknown[] = [];
const currentGrants = async () => (await admin.query(
  `SELECT id, person_id, grantee_user_id, scopes FROM usra.access_grants WHERE household_id = $1 AND revoked_at IS NULL ORDER BY id`, [HOUSEHOLD])).rows;
/** Puts the demo family's own grants back. A revoked grant can't be changed (that is the rule), so triggers are off for this. */
async function restoreGrants() {
  const ids = grantsBefore.map((g: any) => g.id);
  const db = await admin.connect();
  try {
    await db.query(`BEGIN; SET LOCAL session_replication_role = replica`);
    await db.query(`DELETE FROM usra.access_grants WHERE household_id = $1 AND NOT (id = ANY($2)) AND created_at > now() - interval '5 minutes'`, [HOUSEHOLD, ids]);
    await db.query(`UPDATE usra.access_grants SET revoked_at = NULL, revoked_by_user_id = NULL WHERE id = ANY($1)`, [ids]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

before(async () => {
  for (const user of [SARA, MAMA_USER]) {
    tokens[user] = randomBytes(32).toString('base64url');
    await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(tokens[user]).digest(), user]);
  }
  grantsBefore = await currentGrants();
});
after(async () => {
  for (const [table, id] of cleanup.reverse()) await admin.query(`DELETE FROM usra.${table} WHERE id = $1`, [id]);
  for (const t of Object.values(tokens)) await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(t).digest()]);
  await admin.end();
  await closeDb();
});

test('PR7: a doctor opens the chosen documents, and only those, until the link is cancelled', async () => {
  const page = (await mama(`/people/${MAMA}/shares`)).body;
  assert.ok(page.documents.length >= 2, 'the demo gives Mama filed documents');
  const [chosen, other] = page.documents;

  assert.equal((await sara(`/people/${MAMA}/shares`)).status, 404, 'Sara can’t share Mama’s documents');
  assert.equal((await mama(`/people/${MAMA}/shares`, { documentIds: [] })).status, 400);
  const omars = (await sara(`/people/${OMAR}/shares`)).body.documents[0];
  assert.equal((await mama(`/people/${MAMA}/shares`, { documentIds: [omars.id] })).status, 400, 'not someone else’s document');

  const made = await mama(`/people/${MAMA}/shares`, { documentIds: [chosen.id], recipient: 'Dr. Test', days: 1 });
  assert.equal(made.status, 201);
  cleanup.push(['document_shares', made.body.id]);
  const stored = (await admin.query(`SELECT encode(token_sha256, 'hex') AS h FROM usra.document_shares WHERE id = $1`, [made.body.id])).rows[0].h;
  assert.equal(stored, createHash('sha256').update(made.body.path.slice(3)).digest('hex'), 'only the hash is kept');

  const opened = await app.request(made.body.path);          // no sign-in
  assert.equal(opened.status, 200);
  const html = await opened.text();
  assert.match(html, /Documents for/);
  assert.ok(html.includes(chosen.id) && !html.includes(other.id));
  assert.equal(opened.headers.get('referrer-policy'), 'no-referrer');
  assert.match(opened.headers.get('cache-control')!, /no-store/);
  const file = await app.request(`${made.body.path}/${chosen.id}`);
  assert.equal(file.status, 200);
  assert.ok((await file.text()).length > 50);
  assert.equal((await app.request(`${made.body.path}/${other.id}`)).status, 404, 'a document that was not shared');

  const active = (await mama(`/people/${MAMA}/shares`)).body.shares.find((s: any) => s.id === made.body.id);
  assert.equal(active.recipient, 'Dr. Test');
  assert.ok(active.lastOpened, 'the family sees it was opened');

  assert.equal((await mama(`/people/${MAMA}/shares/${made.body.id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await app.request(made.body.path)).status, 404);
  assert.equal((await app.request(`${made.body.path}/${chosen.id}`)).status, 404, 'the file stops too');
  assert.equal((await app.request(`/s/${'x'.repeat(43)}`)).status, 404);
  assert.equal((await app.request('/s/short')).status, 404);
});

test('PR7: a link stops by itself when its time is up', async () => {
  const doc = (await mama(`/people/${MAMA}/shares`)).body.documents[0];
  const token = randomBytes(32).toString('base64url');
  const id = (await admin.query(
    `INSERT INTO usra.document_shares (household_id, person_id, token_sha256, created_by_user_id, created_at, expires_at)
     VALUES ($1, $2, $3, $4, now() - interval '2 days', now() - interval '1 minute') RETURNING id`,
    [HOUSEHOLD, MAMA, createHash('sha256').update(token).digest(), MAMA_USER])).rows[0].id;
  cleanup.push(['document_shares', id]);
  await admin.query(`INSERT INTO usra.document_share_items (household_id, share_id, inbox_item_id) VALUES ($1, $2, $3)`, [HOUSEHOLD, id, doc.id]);
  assert.equal((await app.request(`/s/${token}`)).status, 404);
});

test('PR2–PR4: Mama changes what Sara may do, and takes it back at once', async () => {
  const list = (await mama(`/people/${MAMA}/access`)).body;
  const saraRow = list.members.find((m: any) => m.userId === SARA);
  assert.ok(saraRow.parts.includes('record'));
  assert.equal((await sara(`/people/${MAMA}/access`)).status, 404, 'Sara can’t change Mama’s sharing');
  assert.equal((await sara(`/people/${MAMA}/access/${SARA}`, { parts: ['record', 'approve'] }, 'PUT')).status, 404);
  assert.equal((await mama(`/people/${MAMA}/access/${SARA}`, { parts: ['documents'] }, 'PUT')).status, 400);

  try {
    assert.equal((await mama(`/people/${MAMA}/access/${SARA}`, { parts: ['record'] }, 'PUT')).status, 200);
    assert.deepEqual((await mama(`/people/${MAMA}/access`)).body.members.find((m: any) => m.userId === SARA).parts, ['record']);
    assert.equal((await sara(`/people/${MAMA}`)).status, 200);
    assert.ok(!(await sara('/inbox')).body.items.some((i: any) => i.personId === MAMA), 'her documents are hidden now');
    assert.equal((await sara(`/people/${MAMA}/conditions`, { name: 'Should not work' })).status, 404);

    assert.equal((await mama(`/people/${MAMA}/access/${SARA}`, { parts: [] }, 'PUT')).status, 200);
    assert.equal((await sara(`/people/${MAMA}`)).status, 404, 'closed at once');
  } finally {
    await restoreGrants();
  }
  assert.deepEqual(await currentGrants(), grantsBefore);
});

test('PR2–PR4: a part that stays on gains nothing new', async () => {
  const row = async () => (await admin.query(
    `SELECT scopes FROM usra.access_grants WHERE person_id = $1 AND grantee_user_id = $2 AND revoked_at IS NULL`, [MAMA, SARA])).rows[0].scopes as string[];
  const had = await row();
  const parts = (await mama(`/people/${MAMA}/access`)).body.members.find((m: any) => m.userId === SARA).parts;
  assert.equal((await mama(`/people/${MAMA}/access/${SARA}`, { parts }, 'PUT')).status, 200);
  assert.deepEqual((await row()).sort(), [...had].sort());
});

test('PR10: the activity list says who looked and what was shared, to the person only', async () => {
  await sara(`/people/${MAMA}`);
  const all = (await mama(`/people/${MAMA}/activity`)).body.items;
  assert.ok(all.some((i: any) => i.text === 'Opened the record' && i.who === 'Sara'), 'Sara opening it is there');
  assert.ok(all.some((i: any) => i.text === 'Someone opened the shared link' && i.who === 'Through the link'));
  const privacy = (await mama(`/people/${MAMA}/activity?show=privacy`)).body.items;
  assert.ok(privacy.length > 0 && !privacy.some((i: any) => i.text === 'Filed a document'));
  assert.equal((await sara(`/people/${MAMA}/activity`)).status, 404);
});

test('TD5: add an appointment by hand, then change it', async () => {
  const date = addDays(today, 40);
  const added = await sara('/events', { personId: OMAR, title: 'Test dentist', date, time: '15:30', place: 'Somewhere' });
  assert.equal(added.status, 201);
  cleanup.push(['timeline_events', added.body.id]);
  const seen = (await sara(`/events/${added.body.id}`)).body;
  assert.equal(JSON.stringify(seen).includes('Test dentist'), true);
  const at = async () => (await admin.query(`SELECT starts_at, all_day, location FROM usra.timeline_events WHERE id = $1`, [added.body.id])).rows[0];
  assert.equal((await at()).starts_at.toISOString(), `${date}T12:30:00.000Z`, '15:30 in Qatar');

  assert.equal((await sara(`/events/${added.body.id}`, { title: 'Test dentist', date: addDays(date, 1), time: null }, 'PUT')).status, 200);
  const moved = await at();
  assert.equal(moved.all_day, true);
  assert.equal(moved.location, null);
  assert.equal(localDate(moved.starts_at, 'Asia/Qatar'), addDays(date, 1));

  assert.equal((await sara('/events', { personId: OMAR, title: '', date })).status, 400);
  assert.equal((await sara('/events', { personId: OMAR, title: 'x', date, time: '25:00' })).status, 400);
  assert.equal((await mama('/events', { personId: OMAR, title: 'x', date })).status, 400, 'Omar isn’t shared with Mama');
  const repeating = (await admin.query(`SELECT id FROM usra.timeline_events WHERE person_id = $1 AND recurrence_rule IS NOT NULL LIMIT 1`, [OMAR])).rows[0].id;
  assert.equal((await sara(`/events/${repeating}`, { title: 'x', date }, 'PUT')).status, 400);
});

test('HR4: add, correct and remove a condition and a medicine', async () => {
  const added = await sara(`/people/${SARA_PERSON}/conditions`, { name: 'Test migraine' });
  assert.equal(added.status, 201);
  cleanup.push(['passport_facts', added.body.id]);
  assert.equal((await sara(`/people/${SARA_PERSON}/conditions`, { name: 'test MIGRAINE' })).status, 400, 'once is enough');
  assert.equal((await sara(`/people/${SARA_PERSON}/records/${added.body.id}`, { name: 'Test migraines', details: 'Since school' }, 'PATCH')).status, 200);
  let record = (await sara(`/people/${SARA_PERSON}`)).body;
  const mine = record.conditions.find((c: any) => c.id === added.body.id);
  assert.equal(mine.name, 'Test migraines');
  assert.equal(mine.details, 'Since school');
  assert.equal((await sara(`/people/${SARA_PERSON}/records/${added.body.id}`, undefined, 'DELETE')).status, 200);

  const plain = await sara(`/people/${SARA_PERSON}/medicines`, { name: 'Test cream', directions: 'As on the tube' });
  assert.equal(plain.body.tracked, false);
  cleanup.push(['passport_facts', plain.body.id]);
  record = (await sara(`/people/${SARA_PERSON}`)).body;
  assert.ok(record.medicines.some((m: any) => m.name === 'Test cream'));
  assert.equal((await sara(`/people/${SARA_PERSON}/medicines`, { name: 'Test', perDay: 1 })).status, 400);
  assert.equal((await mama(`/people/${OMAR}/medicines`, { name: 'Test' })).status, 404);
});

test('MS2, MS3, RM2: running out and expiring show up, and the answers stick', async () => {
  const added = await sara(`/people/${SARA_PERSON}/medicines`, { name: 'Test tablets', quantity: 5, perDay: 1, expiresOn: addDays(today, 20) });
  assert.equal(added.body.tracked, true);
  const id = added.body.id;
  cleanup.push(['supplies', id]);
  const mine = async () => (await sara('/reminders')).body.items.filter((i: any) => i.sourceId === id);
  let due = await mine();
  assert.deepEqual(due.map((d: any) => d.kind).sort(), ['expiry', 'refill']);
  const refill = due.find((d: any) => d.kind === 'refill');
  assert.equal(refill.dueOn, addDays(today, 5));
  assert.equal(refill.laterOn, addDays(today, 3), 'two days before');
  assert.ok(!(await mama('/reminders')).body.items.some((i: any) => i.sourceId === id), 'only people who may see it');

  const answer = (r: any, a: string) => sara('/reminders', { kind: r.kind, sourceId: r.sourceId, dueOn: r.dueOn, answer: a });
  assert.equal((await answer(refill, 'later')).status, 200);
  assert.deepEqual((await mine()).map((d: any) => d.kind), ['expiry'], 'out of the way until then');
  const row = (await admin.query(`SELECT id, status, remind_at FROM usra.reminders WHERE supply_id = $1 AND kind = 'refill'`, [id])).rows[0];
  cleanup.push(['reminders', row.id]);
  assert.equal(row.status, 'scheduled');
  assert.equal(localDate(row.remind_at, 'Asia/Qatar'), addDays(today, 3));

  await admin.query(`UPDATE usra.reminders SET remind_at = now() - interval '1 minute' WHERE id = $1`, [row.id]);
  assert.equal((await mine()).length, 2, 'it comes back');
  assert.equal((await answer(refill, 'got_it')).status, 200);
  assert.equal((await answer(due.find((d: any) => d.kind === 'expiry'), 'got_it')).status, 200);
  cleanup.push(['reminders', (await admin.query(`SELECT id FROM usra.reminders WHERE supply_id = $1 AND kind = 'expiry'`, [id])).rows[0].id]);
  due = await mine();
  assert.equal(due.length, 0);
  assert.equal((await answer(refill, 'got_it')).status, 404, 'nothing left to answer');

  // A new pack: counted from today, and the old expiry date goes.
  assert.equal((await sara(`/people/${SARA_PERSON}/supplies/${id}`, { refilled: true, quantity: 30 }, 'PATCH')).status, 200);
  const s = (await admin.query(`SELECT runs_out_on, expires_on FROM usra.supplies WHERE id = $1`, [id])).rows[0];
  assert.equal(s.runs_out_on, addDays(today, 30));
  assert.equal(s.expires_on, null);
  assert.equal((await sara(`/people/${SARA_PERSON}/supplies/${id}`, { stop: true }, 'PATCH')).status, 200);
});

test('IC2: a policy about to end shows up', async () => {
  const id = (await admin.query(
    `INSERT INTO usra.coverages (household_id, person_id, insurer_name, member_number, valid_from, valid_until, created_by_user_id)
     VALUES ($1, $2, 'Test Insurer', 'T 1', $3, $4, $5) RETURNING id`, [HOUSEHOLD, OMAR, addDays(today, -300), addDays(today, 12), SARA])).rows[0].id;
  cleanup.push(['coverages', id]);
  const item = (await sara('/reminders')).body.items.find((i: any) => i.sourceId === id);
  assert.equal(item.kind, 'renewal');
  assert.equal(item.title, 'Test Insurer');
  assert.equal(item.laterOn, addDays(today, 5));
});

test('IN9: search by title and by the words inside, within what you may see', async () => {
  const find = async (who: typeof sara, q: string) => (await who(`/inbox/search?q=${encodeURIComponent(q)}`)).body.items;
  assert.ok((await find(mama, 'hearing aid')).some((i: any) => /Hearing aid/.test(i.title)));
  const inside = await find(mama, 'amlo');
  assert.ok(inside.length > 0 && inside.some((i: any) => /amlodipine/i.test(i.snippet ?? '')), 'half a word, found inside');
  assert.equal((await find(mama, 'inhaler')).length, 0, 'Omar’s letter stays out of Mama’s results');
  assert.ok((await find(sara, 'inhaler')).length > 0);
  for (const odd of ['%', '__', "a' & | !", 'zzzzqq', '()']) assert.ok(Array.isArray(await find(sara, odd)), odd);
  assert.equal((await find(sara, '%%')).length, 0, 'signs are only signs');
});

const settled = async (who: typeof sara, id: string) => {
  for (let i = 0; i < 60; i++) {
    const doc = (await who(`/inbox/${id}`)).body;
    const item = doc.item ?? doc;
    if (item.state !== 'reading') return { doc, item };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('still reading');
};

test('IN10: a voice note waits in the Inbox to be checked, and nothing is filed by itself', async () => {
  const info = (await sara('/voice')).body;
  assert.equal(info.canRecord, false, 'no OpenAI key here');
  const note = info.samples.find((s: any) => s.id === 'mama_visit');
  const saved = await sara('/voice', { text: note.text });
  assert.equal(saved.status, 201);
  assert.equal(saved.body.emergency, null);
  cleanup.push(['inbox_items', saved.body.id]);
  const { item } = await settled(sara, saved.body.id);
  assert.equal(item.state, 'review');
  assert.equal(item.channel, 'voice');
  assert.equal(item.personId, MAMA, 'the note says who it is about');
  const found = (await admin.query(`SELECT kind, review_status, confidence, source_quote FROM usra.extracted_items WHERE inbox_item_id = $1`, [saved.body.id])).rows;
  assert.deepEqual(found.map((f) => f.kind).sort(), ['appointment', 'test_result', 'visit']);
  assert.ok(found.every((f) => note.text.includes(f.source_quote) && Number(f.confidence) > 0.9));
  assert.equal((await admin.query(`SELECT count(*)::int AS n FROM usra.timeline_events WHERE source_item_id IN (SELECT id FROM usra.extracted_items WHERE inbox_item_id = $1)`, [saved.body.id]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n, 0);
  assert.equal((await sara('/voice', { text: note.text })).body.duplicate, true);
});

test('IN10: a dose already given is not a medicine to take, in every sample each quote was said', () => {
  const school = voiceSamples.omar_school;
  assert.ok(!school.found(today).some((f) => f.kind === ('medication' as string)));
  for (const s of Object.values(voiceSamples)) for (const f of s.found(today)) assert.ok(s.text(today).includes(f.source_quote), f.label);
});

test('IN10: an emergency in the note shows 999 at once', async () => {
  const saved = await sara('/voice', { text: `Mama has chest pain right now ${randomBytes(3).toString('hex')}` });
  assert.equal(saved.body.emergency, '999');
  cleanup.push(['inbox_items', saved.body.id]);
  const { item } = await settled(sara, saved.body.id);
  assert.match(item.note, /test mode/, 'no made-up reading of someone’s own words');
  assert.equal((await sara('/voice', { text: ' ' })).status, 400);
  assert.equal((await sara('/voice', { text: 'x'.repeat(2001) })).status, 400);
});

test('IN10: on the public demo, notes count towards the chat’s limit; the samples stay free', async () => {
  Object.assign(process.env, { USRA_LIVE_CHAT: '1', USRA_CHAT_DAILY: '0' });
  try {
    const own = await sara('/voice', { text: `Omar lost a tooth ${randomBytes(3).toString('hex')}` });
    cleanup.push(['inbox_items', own.body.id]);
    const { item } = await settled(sara, own.body.id);
    assert.equal(item.state, 'problem');
    assert.match(item.note, /Yours is saved/);
    const sample = await sara('/voice', { text: voiceSamples.omar_school.text() });
    cleanup.push(['inbox_items', sample.body.id]);
    assert.equal((await settled(sara, sample.body.id)).item.state, 'review');
  } finally {
    delete process.env.USRA_LIVE_CHAT;
    delete process.env.USRA_CHAT_DAILY;
  }
});

test('IN10: recordings become text through OpenAI, and bad ones are refused before that', async () => {
  const send = async (bytes: number, type: string) => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(bytes)], 'n', { type }));
    const r = await app.request('/voice/transcribe', { method: 'POST', headers: { authorization: `Bearer ${tokens[SARA]}` }, body: form });
    return { status: r.status, body: (await r.json()) as any };
  };
  assert.match((await send(10, 'audio/webm')).body.error ?? JSON.stringify((await send(10, 'audio/webm')).body), /Type your note/);

  const realFetch = globalThis.fetch;
  const calls: { url: string; form: FormData; key: string }[] = [];
  let reply: () => Response = () => Response.json({ text: ' Mama is fine. ' });
  config.openaiKey = 'test-key';
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), form: init.body as FormData, key: (init.headers as Record<string, string>).authorization });
    return reply();
  }) as typeof fetch;
  try {
    const ok = await send(5000, 'audio/webm;codecs=opus');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.text, 'Mama is fine.');
    assert.equal(calls[0].url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal((calls[0].form.get('file') as File).name, 'note.webm');
    assert.equal(calls[0].key, 'Bearer test-key');
    assert.equal((await send(5000, 'application/pdf')).status, 400);
    assert.equal((await send(3 * 1024 * 1024, 'audio/webm')).status, 400);
    assert.equal(calls.length, 1, 'refused without a call');
    reply = () => new Response('no', { status: 401 });
    assert.equal((await send(5000, 'audio/mp4')).status, 400);
  } finally {
    globalThis.fetch = realFetch;
    config.openaiKey = null;
  }
});

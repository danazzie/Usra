// Usra chat (US1–US6). Claude is replaced by fixed replies, so this needs no key and costs nothing.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { isEmergency, type Reply } from '../src/agents/concierge.ts';
import { sendMessage } from '../src/routes/chat.ts';
import { closeDb } from '../src/db.ts';
import { config } from '../src/config.ts';

const BASE = process.env.USRA_URL ?? 'http://localhost:8787';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
let token = '';
const started = new Date();

before(async () => {
  token = randomBytes(32).toString('base64url');
  await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(token).digest(), SARA]);
});
after(async () => {
  await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(token).digest()]);
  // The test conversations go; the demo family's own stay.
  await admin.query(`DELETE FROM usra.chat_threads WHERE created_at >= $1 AND user_id = ANY($2)`, [started, [SARA, MAMA_USER]]);
  await admin.end();
  await closeDb();
});

test('US4: an emergency gets 999 at once, and Claude is never asked', async () => {
  let asked = false;
  const out = await sendMessage(SARA, 'Mama has chest pain and feels dizzy', true, async () => { asked = true; throw new Error('no'); });
  assert.equal(asked, false);
  assert.equal(out.message.kind, 'emergency');
  assert.match(out.message.text, /999/);
  for (const t of ['my son swallowed tablets', 'he is not breathing', 'she had a seizure']) assert.ok(isEmergency(t), t);
  for (const t of ['when is the dentist', 'Mama’s blood pressure tablets']) assert.equal(isEmergency(t), false, t);
});

test('US2: sources are checked, and made-up ones or quotes are dropped', async () => {
  let record = '';
  const out = await sendMessage(SARA, 'Which vaccinations has Omar had?', true, async (r): Promise<Reply> => {
    record = r;
    const key = r.match(/\[(F\d+)\] Omar · immunisation record · MMR, dose 2/)![1];
    return { kind: 'answer', refer_to: null, text: 'Omar had MMR dose 2.', open: key,
      sources: [{ ref: key, quote: 'MMR, dose 2' }, { ref: key, quote: 'again' }, { ref: 'F999', quote: 'invented' }, { ref: 'F1', quote: 'words not in it' }] };
  });
  assert.match(record, /Today is/);
  assert.doesNotMatch(record, /3310/, 'the insurance number never goes to Claude');
  const { sources, open } = out.message;
  assert.equal(sources.length, 2, 'duplicates and unknown keys are dropped');
  assert.equal(sources[0].quote, 'MMR, dose 2');
  assert.notEqual(sources[1].quote, 'words not in it', 'a quote that is not in the entry is replaced by its label');
  assert.equal(open?.type, 'fact');
  const { rows } = await admin.query(`SELECT count(*)::int AS n FROM usra.chat_message_citations WHERE message_id = $1`, [out.message.id]);
  assert.equal(rows[0].n, 2);
});

test('US3: a medical question keeps who should answer it', async () => {
  const out = await sendMessage(SARA, 'Can Omar take ibuprofen?', false, async () => (
    { kind: 'medical', refer_to: 'pharmacist', text: 'A pharmacist should answer that.', sources: [], open: null }));
  assert.equal(out.message.referTo, 'pharmacist');
  const thread = await (await fetch(`${BASE}/chat`, { headers: { authorization: `Bearer ${token}` } })).json() as any;
  assert.equal(thread.threadId, out.threadId);
  assert.deepEqual(thread.messages.slice(-4).map((m: any) => m.role), ['user', 'assistant', 'user', 'assistant']);
});

test('the record Claude sees is only what the person asking may see', async () => {
  let record = '';
  await sendMessage(MAMA_USER, 'What is in my record?', true, async (r) => { record = r; return { kind: 'answer', refer_to: null, text: 'ok', sources: [], open: null }; });
  assert.doesNotMatch(record, /Penicillin/, 'Sara’s allergy is private to Sara');
  assert.doesNotMatch(record, new RegExp(OMAR), 'ids are not shown');
  assert.match(record, /Mama · test result · ECG/, 'her own results are there');
});

test('US6: what Usra is keeping an eye on', async () => {
  const r = await fetch(`${BASE}/chat/handling`, { headers: { authorization: `Bearer ${token}` } });
  const { items } = await r.json() as any;
  assert.ok(items.some((i: any) => i.group === 'watching' && /contact lenses/i.test(i.title)));
  // Tablets already on their way are tracked as a delivery, not as running out.
  assert.ok(!items.some((i: any) => i.group === 'watching' && /Amlodipine/.test(i.title)));
  assert.ok(items.every((i: any) => !/\d{4}-\d{2}-\d{2}/.test(i.note)), 'dates are written for people');
});

test('dates reach Claude with their weekday, and a wrong one in the reply is corrected', async () => {
  let record = '';
  const out = await sendMessage(SARA, 'When are Layla’s vaccines?', true, async (r): Promise<Reply> => {
    record = r;
    return { kind: 'answer', refer_to: null, text: 'From Saturday 24 January 2027.', sources: [], open: null };
  });
  assert.equal(out.message.text, 'From Sunday 24 January 2027.');
  assert.match(record, /Today is (Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day \d/);
  assert.doesNotMatch(record.replace(/"[^"]*"/g, ''), /\b\d{4}-\d{2}-\d{2}\b/, 'no bare date is left for Claude to work out');
});

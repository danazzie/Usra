// The demo's documents (src/demo-documents.ts) and its sign-in (db/migrations/0012), on the local database.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { app } from '../src/app.ts';
import { config } from '../src/config.ts';
import { wrongWeekdays } from '../src/dates.ts';
import { asUser, closeDb } from '../src/db.ts';
import { demoDocuments } from '../src/demo-documents.ts';
import { searchDocuments } from '../src/rag/index.ts';
import { readStored } from '../src/storage.ts';

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const DEMO = 'sara@usra-demo.test';
const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const was = process.env.USRA_DEMO_CODES;
const started = new Date();
const other = `visitor-${randomUUID()}@example.test`;
const post = async (path: string, json: unknown) => {
  const r = await app.request(`/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};

before(() => { process.env.USRA_DEMO_CODES = '1'; });
after(async () => {
  if (was === undefined) delete process.env.USRA_DEMO_CODES; else process.env.USRA_DEMO_CODES = was;
  await admin.query(`DELETE FROM usra.login_codes WHERE created_at >= $1 AND email = ANY($2)`, [started, [DEMO, other]]);
  await admin.end();
  await closeDb();
});

test('every finding quotes its document word for word, on any day', () => {
  for (const today of ['2027-01-01', '2027-02-28', '2028-02-29', '2027-12-31']) {
    for (const d of demoDocuments(today)) {
      for (const f of d.found) assert.ok(d.text.includes(f.quote), `${d.key}: ${f.quote}`);
      assert.deepEqual(wrongWeekdays(d.text, today), [], d.key);
      assert.match(d.text, /\(DEMO/, `${d.key} says it is made up`);
    }
  }
});

test('the demo documents are there, with their files, and can be found by a question', async () => {
  const items = (await admin.query(`SELECT title, status, object_key, content_sha256 FROM usra.inbox_items WHERE title = ANY($1)`, [demoDocuments('2027-01-01').map((d) => d.title)])).rows;
  assert.ok(items.length >= 9);
  const lab = items.find((i) => i.title.startsWith('Lab report'))!;
  assert.deepEqual(createHash('sha256').update(await readStored(lab.object_key)).digest(), lab.content_sha256);
  const asked = { 'What did the lab report say about vitamin B12?': 'Lab report', 'Does our insurance cover dental cleaning?': 'Insurance summary', 'What should school have for his asthma?': 'School asthma letter' };
  for (const [question, title] of Object.entries(asked)) {
    const found = await asUser(SARA, (db) => searchDocuments(db, question, 4, 'keyword'));
    assert.ok(found.some((p) => p.title.startsWith(title)), question);
  }
});

test('many visitors can sign in to the demo account, each with their own code', async () => {
  const codes: string[] = [];
  for (let i = 0; i < 8; i++) {
    const r = await post('/start', { email: DEMO });
    assert.equal(r.status, 200);
    codes.push(r.body.demoCode);
  }
  const first = await post('/finish', { email: DEMO, code: codes[0] });
  assert.equal(first.status, 200, 'a later visitor’s code does not cancel the first one');
  assert.equal(first.body.userId, SARA);
  assert.equal((await post('/finish', { email: DEMO, code: codes[7] })).status, 200);
  if (!codes.slice(1).includes(codes[0])) assert.equal((await post('/finish', { email: DEMO, code: codes[0] })).status, 401, 'a code works once');
  for (const token of [first.body.token]) await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(token).digest()]);
});

test('every other address keeps its limit, and never sees its code', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await post('/start', { email: other });
    assert.deepEqual(r.body, { sent: true });
  }
  assert.equal((await post('/start', { email: other })).status, 429);
  for (const sql of ['usra.auth_start_demo_login($1, sha256(\'x\'))', 'usra.auth_finish_demo_login($1, sha256(\'x\'), sha256(\'y\'))'])
    await assert.rejects(admin.query(`SELECT ${sql}`, [other]), /not a demo account/);
});

test('without the demo setting, the demo accounts have the usual limit', async () => {
  delete process.env.USRA_DEMO_CODES;
  const r = await post('/start', { email: DEMO });
  process.env.USRA_DEMO_CODES = '1';
  assert.equal(r.status, 429);
});

// Six more stories: insurance pre-approval, forms, letters in Arabic, repeat orders with a limit, a person
// at Usra who helps, and a simple page for approvals. On a scratch database of its own, in fake mode.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

const DB = 'usra_agent_stories_test';
process.env.USRA_DB = DB;
process.env.USRA_FAKE_CLAUDE = '1';
delete process.env.DATABASE_URL;
delete process.env.USRA_LIVE_CHAT;
delete process.env.OPENAI_API_KEY;
const { config } = await import('../src/config.ts');
const { app } = await import('../src/app.ts');
const { asUser, closeDb } = await import('../src/db.ts');

const SARA = '5a5a0000-0000-4000-8000-000000000001', HUDA = '5a5a0000-0000-4000-8000-000000000002', NOOR = '5a5a0000-0000-4000-8000-000000000003';
const P = { sara: '5a5a0000-0000-4000-8000-0000000000b1', omar: '5a5a0000-0000-4000-8000-0000000000b2', mama: '5a5a0000-0000-4000-8000-0000000000b3', layla: '5a5a0000-0000-4000-8000-0000000000b4' };

const server = new pg.Client({ ...config.pg, database: 'postgres', user: 'postgres' });
let admin: pg.Pool;
const tokens: Record<string, string> = {};
const as = (user: string) => async (path: string, json?: unknown, method = json === undefined ? 'GET' : 'POST') => {
  const r = await app.request(path, { method, headers: { authorization: `Bearer ${tokens[user]}`, 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const sara = as(SARA), mama = as(HUDA), noor = as(NOOR);
const one = async (sql: string, values: unknown[] = []) => (await admin.query(sql, values)).rows[0];
const taskOf = async (title: string, who = sara) => (await who('/tasks')).body.tasks.find((t: any) => t.title === title);
const detail = async (id: string, who = sara) => (await who(`/tasks/${id}`)).body;
const decide = async (taskId: string, decision: string, who = sara) => {
  const { action: a } = await detail(taskId, who);
  return who(`/tasks/actions/${a.id}/decide`, { decision, payloadSha256: a.payloadSha256 });
};
const page = async (path: string, form?: Record<string, string>) => {
  const r = await app.request(path, form ? { method: 'POST', body: new URLSearchParams(form) } : {});
  return { status: r.status, text: await r.text(), to: r.headers.get('location'), headers: r.headers };
};
const insurerIsReady = () => admin.query(`UPDATE usra.actions SET result = result || jsonb_build_object('sent_at', now() - interval '2 minutes') WHERE kind = 'preapproval' AND state = 'waiting_reply'`);

before(async () => {
  await server.connect();
  await server.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  execFileSync('bash', [new URL('../../scripts/db.sh', import.meta.url).pathname, 'setup'], { env: { ...process.env, USRA_DB: DB }, stdio: ['ignore', 'ignore', 'inherit'] });
  admin = new pg.Pool({ ...config.pg, database: DB, user: 'postgres', max: 1 });
  for (const user of [SARA, HUDA, NOOR]) {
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

test('Arabic: each line beside its English, and not filed until someone compared them', async () => {
  const list = (await sara('/inbox')).body;
  const letter = (list.items ?? list).find((d: any) => /Bone and Joint/.test(d.title));
  const doc = await (async () => { const b = (await sara(`/inbox/${letter.id}`)).body; return b.item ?? b; })();
  assert.equal(doc.language, 'ar');
  assert.equal(doc.translation.length, 10);
  assert.ok(doc.translation.every((l: any) => /[\u0600-\u06FF]/.test(l.original) && l.english && !/[\u0600-\u06FF]/.test(l.english)));
  const mri = doc.findings.find((f: any) => /MRI/.test(f.label));
  assert.match(mri.quote, /للركبة/);
  assert.match(mri.quoteEnglish, /MRI scan of the right knee within four weeks/);
  const choices = doc.findings.map((f: any) => ({ id: f.id, keep: true }));
  const early = await sara(`/inbox/${letter.id}/file`, { choices });
  assert.equal(early.status, 400);
  assert.match(early.body.message, /Compare the English/);
  assert.equal((await one(`SELECT status FROM usra.inbox_items WHERE id = $1`, [letter.id])).status, 'needs_review');
  assert.equal((await sara(`/inbox/${letter.id}/file`, { choices, translationChecked: true })).status, 200);
  const filed = await one(`SELECT status, translation_checked_by_user_id AS by FROM usra.inbox_items WHERE id = $1`, [letter.id]);
  assert.deepEqual(filed, { status: 'filed', by: SARA });
});

test('IC5: each message to the insurer needs its own yes, and the answer is filed when it comes', async () => {
  const { id } = await taskOf('Insurance approval: MRI of the right knee for Mama');
  const asked = await detail(id);
  assert.equal(asked.action.state, 'awaiting_approval');
  assert.ok(asked.action.discloses.some((d: string) => /ending 07/.test(d)));
  assert.equal(asked.exchange.length, 0, 'nothing is sent before the yes');
  assert.equal((await sara(`/tasks/${id}/letter`, { documentId: P.mama })).status, 400, 'the insurer hasn’t asked yet');
  assert.equal((await decide(id, 'approve')).status, 200);
  const wanted = await detail(id);
  assert.equal(wanted.action.result.problem, 'letter_needed');
  assert.ok(wanted.letters[0].mentions && /Bone and Joint/.test(wanted.letters[0].title), 'the letter that asks for it comes first');
  const layla = await one(`SELECT id FROM usra.inbox_items WHERE person_id = $1 AND status = 'filed' LIMIT 1`, [P.layla]);
  assert.equal((await sara(`/tasks/${id}/letter`, { documentId: layla.id })).status, 400, 'never another person’s document');
  assert.equal((await sara(`/tasks/${id}/letter`, { documentId: wanted.letters[0].id })).status, 200);
  const second = await detail(id);
  assert.equal(second.action.state, 'awaiting_approval');
  assert.ok(second.action.discloses.some((d: string) => /Bone and Joint/.test(d)));
  assert.ok(!second.exchange.some((x: any) => /here is the letter/.test(x.text)), 'the letter waits for its own yes');
  await decide(id, 'approve');
  assert.equal((await detail(id)).action.state, 'waiting_reply');
  await insurerIsReady();
  await Promise.all([sara('/tasks'), sara('/tasks')]);
  const done = await detail(id);
  assert.equal(done.action.state, 'confirmed');
  assert.ok(done.action.result.validUntil && done.action.result.yourPart);
  assert.equal(done.exchange.filter((x: any) => /: approved\./.test(x.text)).length, 1, 'two readers, one answer');
  assert.equal((await one(`SELECT count(*)::int AS n FROM usra.approvals p JOIN usra.actions a ON a.id = p.action_id WHERE a.task_id = $1`, [id])).n, 2);
});

test('IC5: a no is shown with the insurer’s reason, and a second ask opens the first', async () => {
  const made = await sara('/tasks/preapproval', { personId: P.sara, treatment: 'Teeth whitening' });
  assert.equal(made.status, 201);
  assert.equal((await sara('/tasks/preapproval', { personId: P.sara, treatment: 'teeth whitening' })).body.id, made.body.id);
  const id = made.body.id;
  await decide(id, 'approve');
  const { letters } = await detail(id);
  await sara(`/tasks/${id}/letter`, { documentId: letters[0].id });
  await decide(id, 'approve');
  await insurerIsReady();
  const no = await detail(id);
  assert.equal(no.action.result.problem, 'insurer_no');
  assert.ok(no.exchange.some((x: any) => /not approved.*cosmetic/.test(x.text)));
  assert.equal((await mama('/tasks/preapproval', { personId: P.layla, treatment: 'MRI' })).status, 400, 'Mama can’t ask for Layla');
});

test('AP8: one yes covers later orders inside the limit, and nothing outside it', async () => {
  const supply = await one(`SELECT id FROM usra.supplies WHERE person_id = $1 AND name = 'Atorvastatin 20 mg'`, [P.mama]);
  const made = await sara(`/people/${P.mama}/supplies/${supply.id}/repeat`, { limit: 65 });
  assert.equal(made.status, 201);
  assert.equal((await one(`SELECT count(*)::int AS n FROM usra.standing_orders WHERE supply_id = $1`, [supply.id])).n, 0, 'nothing repeats before the yes');
  await decide(made.body.id, 'approve');
  const order = async () => one(`SELECT id, price_limit_qar, next_on::text, next_on > current_date AS later FROM usra.standing_orders WHERE supply_id = $1 AND stopped_at IS NULL`, [supply.id]);
  assert.ok((await order()).later);
  const orders = async () => (await sara('/tasks')).body.tasks.filter((t: any) => t.kind === 'order' && t.title === 'Atorvastatin 20 mg for Mama');
  assert.equal((await orders()).length, 0);

  const due = () => admin.query(`UPDATE usra.standing_orders SET next_on = current_date WHERE supply_id = $1`, [supply.id]);
  await due();
  await mama('/tasks');
  assert.equal((await one(`SELECT count(*)::int AS n FROM usra.tasks WHERE supply_id = $1 AND kind = 'order'`, [supply.id])).n, 0, 'only for the person who approved it');
  await Promise.all([sara('/tasks'), sara('/tasks')]);
  const [first, ...more] = await orders();
  assert.equal(more.length, 0, 'ordered once');
  const placed = await detail(first.id);
  assert.equal(placed.action.state, 'confirmed');
  assert.ok(placed.action.automatic);
  assert.ok((await order()).later, 'and not again tomorrow');

  // The price is now over the limit: the same standing order no longer covers it.
  await admin.query(`UPDATE usra.deliveries SET delivered_at = now() WHERE supply_id = $1`, [supply.id]);
  await admin.query(`UPDATE usra.standing_orders SET price_limit_qar = 50 WHERE supply_id = $1`, [supply.id]);
  await due();
  const ask = (await orders()).find((t: any) => t.id !== first.id);
  const waits = await detail(ask.id);
  assert.equal(waits.action.state, 'awaiting_approval');
  assert.deepEqual(waits.action.changes, [{ what: 'Price', was: 'up to QAR 50', now: 'QAR 62' }]);
  assert.ok(!waits.exchange.some((x: any) => x.direction === 'out'), 'nothing went to the pharmacy');
  await decide(ask.id, 'approve');
  assert.equal((await detail(ask.id)).action.state, 'confirmed', 'the new yes covers this one order');

  assert.equal((await sara(`/people/${P.mama}/supplies/${supply.id}/repeat`, undefined, 'DELETE')).status, 200);
  await due();
  assert.equal((await orders()).length, 2, 'stopped means stopped');
});

test('AP8: the database refuses a standing order that nobody approved', async () => {
  const a = await one(`SELECT a.*, encode(payload_sha256, 'hex') AS hash FROM usra.actions a WHERE kind = 'order' AND person_id = $1 AND state = 'awaiting_approval' LIMIT 1`, [P.sara]);
  const s = a.payload.supply_id;
  await admin.query(`UPDATE usra.standing_orders SET stopped_at = now() WHERE supply_id = $1`, [s]);
  const { asAgent } = await import('../src/db.ts');
  await assert.rejects(asAgent(SARA, (db) => db.query(
    `INSERT INTO usra.standing_orders (household_id, person_id, supply_id, counterparty_id, item, pack, price_limit_qar, next_on, action_id, payload_sha256, approved_by_user_id)
     VALUES ($1, $2, $3, $4, 'Iron tablets', '60 tablets', 999, current_date, $5, $6, $7)`, [a.household_id, a.person_id, s, a.counterparty_id, a.id, a.payload_sha256, SARA])), /row-level security/);
});

test('Forms: copied from the record with sources, gaps left empty, and never sent', async () => {
  const list = (await sara(`/people/${P.layla}/forms`)).body;
  assert.deepEqual(list.templates.map((t: any) => t.id), ['school_health', 'clinic_new']);
  const { body: made } = await sara(`/people/${P.layla}/forms`, { templateId: 'school_health' });
  const form = (await sara(`/forms/${made.id}`)).body;
  const field = (key: string) => form.sections.flatMap((s: any) => s.fields).find((f: any) => f.key === key);
  assert.match(field('allergies').value, /egg/i);
  assert.ok(field('allergies').source.text);
  assert.equal(field('parent').value, 'Sara');
  for (const key of ['permission', 'signature', 'phone', 'class']) { assert.equal(field(key).value, ''); assert.ok(field(key).hint); }
  const blank = await page(form.print);
  assert.equal(blank.status, 200);
  assert.match(blank.text, /Not checked yet/);
  assert.equal((await page(form.print.replace(/s=[^&]+/, 's=x'))).status, 403);
  assert.equal((await sara(`/forms/${made.id}`, { answers: { class: '1B' }, checked: true }, 'PATCH')).status, 200);
  const after = (await sara(`/forms/${made.id}`)).body;
  assert.ok(after.checked);
  assert.equal(after.sections[0].fields.find((f: any) => f.key === 'class').source.text, 'Written by you');
  await sara(`/forms/${made.id}`, { answers: { class: '1C' } }, 'PATCH');
  assert.equal((await sara(`/forms/${made.id}`)).body.checked, false, 'a change needs reading again');
  assert.equal((await sara(`/forms/${made.id}`, { answers: { nonsense: 'x' } }, 'PATCH')).status, 400);
  assert.equal((await mama(`/forms/${made.id}`)).status, 404);
  assert.equal((await sara(`/people/${P.mama}/forms`, { templateId: 'school_health' })).status, 400, 'a school form is for a child');
  assert.equal((await sara(`/forms/${made.id}`, undefined, 'DELETE')).status, 200);
});

test('OP1, OP2: an operator sees the task and what it shares, suggests, and never approves', async () => {
  assert.equal((await noor('/me')).body.operator, true);
  assert.equal((await sara('/me')).body.operator, false);
  assert.equal((await sara('/ops')).status, 404);
  assert.equal(await asUser(NOOR, async (db) => (await db.query(`SELECT count(*)::int AS n FROM usra.tasks`)).rows[0].n), 0, 'no rows of any family');
  assert.equal((await noor(`/people/${P.layla}`)).status, 404);

  const [job] = (await noor('/ops')).body.items;
  assert.equal(job.title, 'Growth check for Layla');
  assert.equal((await noor(`/ops/${job.id}`)).status, 403, 'not before taking it on');
  assert.equal((await noor(`/ops/${job.id}/claim`, {})).status, 200);
  const seen = (await noor(`/ops/${job.id}`)).body;
  assert.equal(seen.private, null);
  assert.ok(!/DHP|egg|allerg/i.test(JSON.stringify(seen)), 'no card number and nothing from the record');
  assert.equal((await noor(`/ops/${job.id}/details`, { reason: 'why' })).status, 400);
  await noor(`/ops/${job.id}/details`, { reason: 'The clinic asks for her date of birth' });
  assert.ok((await noor(`/ops/${job.id}`)).body.private.until);
  await admin.query(`UPDATE usra.ops_access SET expires_at = now()`);
  assert.equal((await noor(`/ops/${job.id}`)).body.private, null, 'hidden again');

  const t = await taskOf('Growth check for Layla');
  assert.ok((await detail(t.id)).help.started);
  assert.equal((await noor(`/ops/${job.id}/suggest`, { slotId: seen.times[0].slotId })).status, 200);
  const asked = await detail(t.id);
  assert.equal(asked.action.state, 'awaiting_approval');
  assert.match(asked.action.purpose, /Noor at Usra/);
  assert.equal(asked.help, null);
  assert.equal((await noor(`/tasks/actions/${asked.action.id}/decide`, { decision: 'approve', payloadSha256: asked.action.payloadSha256 })).status, 404);
  assert.equal((await noor(`/ops/${job.id}`)).status, 403, 'handed back: closed to them');
  await decide(t.id, 'approve');
  assert.ok(['confirmed', 'awaiting_approval', 'needs_family'].includes((await detail(t.id)).action.state));
  const log = (await sara(`/people/${P.layla}/activity`)).body.items;
  assert.ok(log.some((l: any) => l.who === 'A person at Usra' && /date of birth/.test(l.text) && /The clinic asks/.test(l.about)));
});

test('OP1: the family can ask for help with a stuck task, and take it back', async () => {
  const t = await taskOf('Insurance approval: Food allergy test for Layla');
  assert.ok((await detail(t.id)).canAskHelp);
  assert.equal((await mama(`/tasks/${t.id}/help`, {})).status, 404);
  assert.equal((await sara(`/tasks/${t.id}/help`, { note: 'Which letter do they mean?' })).status, 201);
  const job = (await noor('/ops')).body.items.find((i: any) => i.title === t.title);
  await noor(`/ops/${job.id}/claim`, {});
  assert.ok(!/DHP \d/.test(JSON.stringify((await noor(`/ops/${job.id}`)).body)));
  assert.equal((await sara(`/tasks/${t.id}/help`, undefined, 'DELETE')).status, 200);
  assert.equal((await noor(`/ops/${job.id}/reply`, { text: 'The one from the allergy clinic.' })).status, 403);
  await sara(`/tasks/${t.id}/help`, {});
  const again = (await noor('/ops')).body.items[0];
  await noor(`/ops/${again.id}/claim`, {});
  assert.equal((await noor(`/ops/${again.id}/reply`, { text: 'The one from the allergy clinic.' })).status, 200);
  assert.ok((await detail(t.id)).exchange.some((x: any) => x.text === 'Noor at Usra: The one from the allergy clinic.'));
});

test('PR6: one question about the person, opening changes nothing, and a yes is asked twice', async () => {
  const { body } = await mama('/simple-link', {});
  const made = await sara('/tasks/preapproval', { personId: P.mama, treatment: 'Physiotherapy' });
  const before = await detail(made.body.id);
  const shown = await page(body.path);
  assert.equal(shown.status, 200);
  assert.match(shown.text, /Physiotherapy/i);
  assert.match(shown.text, /Sara asked for this/);
  assert.match(shown.text, /Your name and date of birth/);
  assert.ok(!/Mama/.test(shown.text), 'it speaks to the person');
  assert.match(shown.headers.get('content-security-policy')!, /form-action 'self'/);
  assert.ok(!/Atorvastatin|blood pressure/i.test(shown.text), 'nothing from the record');
  const form = { id: before.action.id, hash: before.action.payloadSha256 };
  const sure = await page(body.path, { ...form, answer: 'ask' });
  assert.equal(sure.status, 303);
  assert.equal((await detail(made.body.id)).action.state, 'awaiting_approval', 'one tap is not a yes');
  assert.match((await page(new URL(sure.to!, `http://x${body.path}`).pathname + new URL(sure.to!, `http://x${body.path}`).search)).text, /Yes, go ahead/);
  const wrong = await page(body.path, { ...form, hash: 'a'.repeat(64), answer: 'approve' });
  assert.match(wrong.to!, /said=changed/);
  assert.match((await page(body.path, { ...form, answer: 'approve' })).to!, /said=yes/);
  assert.equal((await detail(made.body.id)).action.result.problem, 'letter_needed');
  assert.equal((await one(`SELECT approved_by_user_id AS by FROM usra.approvals WHERE action_id = $1`, [form.id])).by, HUDA);

  // Someone else's question can't be answered from it.
  const other = await one(`SELECT id, encode(payload_sha256, 'hex') AS hash FROM usra.actions WHERE person_id <> $1 AND state = 'awaiting_approval' LIMIT 1`, [P.mama]);
  await page(body.path, { ...other, answer: 'approve' });
  assert.equal((await one(`SELECT state FROM usra.actions WHERE id = $1`, [other.id])).state, 'awaiting_approval');

  const next = (await mama('/simple-link', {})).body.path;
  assert.equal((await page(body.path)).status, 404, 'a new link turns the old one off');
  await mama('/simple-link', undefined, 'DELETE');
  assert.equal((await page(next)).status, 404);
  assert.equal((await sara('/simple-link')).body.link, null, 'Sara sees only her own');
});

test('the nightly refresh puts every example back', async () => {
  const { refreshDemo } = await import('../src/demo-refresh.ts');
  const db = await admin.connect();
  try { await db.query('BEGIN'); await refreshDemo(db, { onceADay: false }); await db.query('COMMIT'); } finally { db.release(); }
  assert.equal((await taskOf('Insurance approval: MRI of the right knee for Mama')).group, 'needs_you');
  assert.equal((await one(`SELECT count(*)::int AS n FROM usra.standing_orders WHERE stopped_at IS NULL`)).n, 2);
  assert.equal((await noor('/ops')).body.items.length, 1);
  assert.equal((await one(`SELECT status FROM usra.inbox_items WHERE language = 'ar'`)).status, 'needs_review');
});

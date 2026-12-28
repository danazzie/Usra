// Prevention reminders (milestone 6), against the local database and a running server.
// Resets the demo guidance before and after (db/seed/demo_guidance.sql).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { config } from '../src/config.ts';
import { addMonths } from '../src/routes/prevention.ts';

const BASE = process.env.USRA_URL ?? 'http://localhost:8787';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const HH = '5a5a0000-0000-4000-8000-0000000000aa';
const SARA_PERSON = '5a5a0000-0000-4000-8000-0000000000b1';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const MAMA = '5a5a0000-0000-4000-8000-0000000000b3';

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
  input: readFileSync(new URL('../../db/seed/demo_guidance.sql', import.meta.url)), stdio: ['pipe', 'ignore', 'inherit'],
});
const items = async (person: string) => (await sara(`/people/${person}/prevention`)).body.items as any[];
const item = async (person: string, code: string) => (await items(person)).find((i) => i.code === code);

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
});

test('months are added the way Postgres adds them', () => {
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonths('2023-01-31', 1), '2023-02-28');
  assert.equal(addMonths('2020-10-26', 18), '2022-04-26');
  assert.equal(addMonths('2024-06-26', 36), '2027-06-26');
  assert.equal(addMonths('1958-03-03', 600), '2008-03-03');
});

test('RM3–RM5: what is due follows the guidance and the record, and agrees with the database', async () => {
  const omar = await items(OMAR);
  const varicella = omar.find((i) => i.code === 'varicella_2');
  assert.equal(varicella.status, 'due');
  assert.equal(varicella.last, null, 'not on his card');
  assert.equal(varicella.demo, true);
  assert.match(varicella.source.url, /^https:\/\/www\.moph\.gov\.qa\//);
  assert.equal(omar.find((i) => i.code === 'mmr_2').status, 'done');
  assert.ok(!omar.some((i) => i.code === 'breast_screening'), 'rules for women only');
  assert.ok(!omar.some((i) => i.code === 'bowel_screening'), 'too far off to show');

  const mamas = await items(MAMA);
  assert.equal(mamas.find((i) => i.code === 'bowel_screening').status, 'due');
  const breast = mamas.find((i) => i.code === 'breast_screening');
  assert.equal(breast.status, 'later');
  assert.equal(breast.dueOn, addMonths(breast.last.date, 36), 'every three years from the last one');
  assert.equal(breast.ages, '45 to 69 years');
  assert.ok(!mamas.some((i) => i.code === 'hpv'), 'aged out, never had it: not shown');

  // The app and the database's own matching rule give the same dates.
  for (const person of [SARA_PERSON, OMAR, MAMA]) {
    const db = (await admin.query(
      `SELECT r.id, g.due_on FROM usra.guidance_rules r CROSS JOIN LATERAL usra.guidance_due_on(r.id, $1, current_date) g`, [person])).rows;
    const app = (await items(person)).filter((i) => i.dueOn && i.status !== 'upcoming');
    for (const row of db) assert.equal(app.find((i) => i.ruleId === row.id)?.dueOn, row.due_on, `${person} ${row.id}`);
    assert.equal(app.length, db.length);
  }
});

test('RM4: remind me, got it, and the database refuses a reminder no guidance backs', async () => {
  const breast = await item(MAMA, 'breast_screening');
  assert.equal((await sara(`/people/${MAMA}/prevention/${breast.ruleId}/reminder`, { action: 'remind' })).status, 200);
  const reminded = await item(MAMA, 'breast_screening');
  assert.equal(reminded.reminder.status, 'scheduled');
  const twoWeeksBefore = new Date(`${breast.dueOn}T09:00:00+03:00`);
  twoWeeksBefore.setUTCDate(twoWeeksBefore.getUTCDate() - 14);
  assert.equal(reminded.reminder.remindAt, twoWeeksBefore.toISOString());

  const bowel = await item(MAMA, 'bowel_screening');
  const handling = async () => (await sara('/chat/handling')).body.items.filter((i: any) => i.id.startsWith('prevention-'));
  assert.ok((await handling()).some((i: any) => /Bowel screening/.test(i.title) && /demo guidance/.test(i.note)));
  assert.equal((await sara(`/people/${MAMA}/prevention/${bowel.ruleId}/reminder`, { action: 'got_it' })).status, 200);
  assert.ok(!(await handling()).some((i: any) => /Bowel screening/.test(i.title)), 'got it: not shown again for this date');

  await assert.rejects(admin.query(
    `INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, due_on, remind_at)
     VALUES ($1, $2, 'check_up', $3, current_date + 3, now())`, [HH, MAMA, bowel.ruleId]), /no approved guidance matches/);
});

test('RM5: recording it moves the next date; nothing in the future', async () => {
  const v = await item(OMAR, 'varicella_2');
  assert.equal((await sara(`/people/${OMAR}/prevention/${v.ruleId}/done`, { date: '2099-01-01' })).status, 400);
  assert.equal((await sara(`/people/${OMAR}/prevention/${v.ruleId}/done`, { date: '2019-01-01' })).status, 400, 'before he was born');
  assert.equal((await sara(`/people/${OMAR}/prevention/${v.ruleId}/done`, { date: '2022-05-10' })).status, 201);
  const after = await item(OMAR, 'varicella_2');
  assert.equal(after.status, 'done');
  assert.equal(after.last.date, '2022-05-10');
  const vaccinations = (await sara(`/people/${OMAR}/records?view=vaccinations`)).body.items;
  assert.ok(vaccinations.some((i: any) => i.label === 'Chickenpox (varicella), dose 2'), 'it is on his vaccination card');
});

test('Demo guidance can never look signed off; privacy holds', async () => {
  const { rows: [rule] } = await admin.query(`SELECT id FROM usra.guidance_rules WHERE status = 'demo' LIMIT 1`);
  await assert.rejects(admin.query(`UPDATE usra.guidance_rules SET approved_by = 'Dr. Someone, GP', approved_at = now() WHERE id = $1`, [rule.id]));
  await assert.rejects(admin.query(`UPDATE usra.guidance_rules SET description = 'changed' WHERE id = $1`, [rule.id]), /only be retired/);
  assert.equal((await mama(`/people/${OMAR}/prevention`)).status, 404);
  assert.equal((await mama(`/people/${MAMA}/prevention`)).status, 200);
});

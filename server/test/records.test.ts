// The record (milestone 3), against the local database with the demo family and a running server.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { config } from '../src/config.ts';
import { documentGroup, documentLabel } from '../src/record-groups.ts';

const BASE = process.env.USRA_URL ?? 'http://localhost:8787';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA_USER = '5a5a0000-0000-4000-8000-000000000002';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const MAMA = '5a5a0000-0000-4000-8000-0000000000b3';
const SARA_PERSON = '5a5a0000-0000-4000-8000-0000000000b1';

const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const tokens: Record<string, string> = {};
const as = (user: string) => async (path: string, init: { method?: string; json?: unknown } = {}) => {
  const r = await fetch(`${BASE}${path}`, {
    method: init.method ?? (init.json ? 'POST' : 'GET'),
    headers: { authorization: `Bearer ${tokens[user]}`, ...(init.json ? { 'content-type': 'application/json' } : {}) },
    body: init.json ? JSON.stringify(init.json) : undefined,
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const sara = as(SARA);
const mama = as(MAMA_USER);

before(async () => {
  for (const user of [SARA, MAMA_USER]) {
    tokens[user] = randomBytes(32).toString('base64url');
    await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`,
      [createHash('sha256').update(tokens[user]).digest(), user]);
  }
});
after(async () => {
  for (const t of Object.values(tokens)) await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(t).digest()]);
  await admin.end();
});

test('HR5: the vaccination card, and adding to it by hand', async () => {
  const before = (await sara(`/people/${OMAR}/records?view=vaccinations`)).body;
  assert.ok(before.items.length >= 7);
  assert.ok(before.items.every((i: any) => i.kind === 'immunisation_record'));
  const dates = before.items.map((i: any) => i.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'newest first');

  assert.equal((await sara(`/people/${OMAR}/records`, { json: { kind: 'immunisation_record', label: 'Future', date: '2099-01-01' } })).status, 400);
  const added = await sara(`/people/${OMAR}/records`, { json: { kind: 'immunisation_record', label: 'Chickenpox, dose 1', date: '2022-01-10' } });
  assert.equal(added.status, 201);
  const after = (await sara(`/people/${OMAR}/records?view=vaccinations`)).body;
  const mine = after.items.find((i: any) => i.id === added.body.id);
  assert.equal(mine.date, '2022-01-10', 'a date stays the same calendar day');
  assert.match(mine.sourceLabel, /^You added this/);

  assert.equal((await sara(`/people/${OMAR}/records/${added.body.id}`, { method: 'DELETE' })).status, 200);
  const gone = (await sara(`/people/${OMAR}/records?view=vaccinations`)).body;
  assert.equal(gone.items.length, before.items.length);
});

test('HR6–HR8: results by type, by field and by time', async () => {
  const all = (await sara(`/people/${MAMA}/records?view=results`)).body;
  assert.ok(all.items.every((i: any) => i.kind === 'test_result'));
  const types = all.resultTypes.map((t: any) => t.code);
  assert.ok(types.includes('heart_test') && types.includes('imaging'));

  const heart = (await sara(`/people/${MAMA}/records?view=results&type=heart_test`)).body;
  assert.ok(heart.items.length >= 1 && heart.items.every((i: any) => i.resultType.code === 'heart_test'));

  const cardiology = (await sara(`/people/${MAMA}/records?field=cardiology`)).body;
  assert.ok(cardiology.items.every((i: any) => i.field?.code === 'cardiology'));
  assert.ok(cardiology.fields.length > 1, 'the other fields stay offered while one is picked');

  const year = (await sara(`/people/${MAMA}/records?view=results&since=1y`)).body;
  const cutoff = new Date(Date.now() - 366 * 86400_000).toISOString().slice(0, 10);
  assert.ok(year.items.every((i: any) => i.date >= cutoff));
  assert.ok(year.items.length < all.items.length, 'the ultrasound from over a year ago is left out');

  assert.equal((await sara(`/people/${MAMA}/records?since=forever`)).status, 400);
});

test('IC1: only the end of the card number, the rest on request and logged', async () => {
  const record = (await sara(`/people/${MAMA}`)).body;
  assert.equal(record.coverage.numberEnd, '07');
  assert.equal(JSON.stringify(record).includes('3310'), false, 'the full number is not in the record');

  const { rows: [{ n: before }] } = await admin.query(`SELECT count(*)::int AS n FROM usra.audit_events WHERE action = 'coverage.number_shown' AND actor_user_id = $1`, [SARA]);
  const shown = await sara(`/people/${MAMA}/coverage/number`, { method: 'POST' });
  assert.equal(shown.body.memberNumber, 'DHP 3310 5521 07');
  const { rows: [{ n: after }] } = await admin.query(`SELECT count(*)::int AS n FROM usra.audit_events WHERE action = 'coverage.number_shown' AND actor_user_id = $1`, [SARA]);
  assert.equal(after, before + 1);
});

test('adults’ records stay private: Mama cannot open Sara’s', async () => {
  assert.equal((await mama(`/people/${SARA_PERSON}/records`)).status, 404);
  assert.equal((await mama(`/people/${SARA_PERSON}/coverage/number`, { method: 'POST' })).status, 404);
  assert.equal((await mama(`/people/${SARA_PERSON}/records`, { json: { kind: 'visit', label: 'x', date: '2024-01-01' } })).status, 404);
});

test('each kind of record is in one group, and documents say what they mostly are', async () => {
  const all = (await sara(`/people/${OMAR}/records`)).body.items;
  let total = 0;
  for (const view of ['vaccinations', 'visits', 'results', 'medicines', 'other']) {
    const part = (await sara(`/people/${OMAR}/records?view=${view}`)).body.items;
    assert.ok(part.every((i: any) => i.group === view), view);
    total += part.length;
  }
  assert.equal(total, all.length, 'nothing is missing or counted twice');
  assert.ok(all.some((i: any) => i.group === 'vaccinations') && all.some((i: any) => i.group === 'visits'));

  const groups = ['vaccinations', 'visits', 'results', 'medicines', 'other', null];
  const inbox = (await sara('/inbox')).body.items;
  assert.ok(inbox.length > 0 && inbox.every((d: any) => groups.includes(d.group)));

  assert.equal(documentGroup(['instruction', 'immunisation_record', 'visit']), 'vaccinations');
  assert.equal(documentGroup(['instruction', 'appointment']), 'visits');
  assert.equal(documentGroup(['visit', 'test_result']), 'results');
  assert.equal(documentGroup(['coverage']), 'other');
  assert.equal(documentGroup(null), null);
  assert.equal(documentLabel(['appointment', 'check_up']), 'Appointment');
  assert.equal(documentLabel(['visit', 'check_up']), 'Visit', 'one that already happened');
});

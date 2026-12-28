// Inbox end to end, against the local database (scripts/db.sh) and a running server (npm run dev).
// Claude is replaced by a fixed reading, so this needs no key and costs nothing.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { readDocument, type Reading } from '../src/agents/reader.ts';
import { closeDb } from '../src/db.ts';
import { config } from '../src/config.ts';
import { saveFile, sha256 } from '../src/storage.ts';

const BASE = process.env.USRA_URL ?? 'http://localhost:8787';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const OMAR = '5a5a0000-0000-4000-8000-0000000000b2';
const SARA_PERSON = '5a5a0000-0000-4000-8000-0000000000b1';
const HOUSEHOLD = '5a5a0000-0000-4000-8000-0000000000aa';

// Only for setup: a session for Sara, made directly (the sign-in code goes to the server log).
const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
let token = '';
const call = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const r = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.json ? { 'content-type': 'application/json' } : {}) },
    body: init.json ? JSON.stringify(init.json) : init.body,
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};

const inAWeek = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
const reading = (forId: string | null): Reading => ({
  is_health_document: true, legible: true, title: 'Test letter', document_date: null, medical_field: 'ophthalmology',
  for_name_as_written: 'Omar S.', for_person_id: forId, summary: 'An eye test invitation.',
  items: [
    { kind: 'appointment', label: 'Eyesight check', date: inAWeek, time: '15:30', end_time: null, place: 'Clinic 4',
      details: 'Bring his health card', recommended: false, due_within_days: null, result_type: null, source_page: 1, source_quote: 'Clinic 4, 3:30 pm', confidence: 'high' },
    { kind: 'check_up', label: 'Dental check-up', date: null, time: null, end_time: null, place: null, details: null,
      recommended: true, due_within_days: 28, result_type: null, source_page: 1, source_quote: 'Dental check-up advised within 4 weeks.', confidence: 'high' },
    { kind: 'instruction', label: 'Not for the record', date: null, time: null, end_time: null, place: null, details: null,
      recommended: false, due_within_days: null, result_type: null, source_page: 1, source_quote: 'Something else', confidence: 'low' },
  ],
});

async function upload(text: string) {
  const form = new FormData();
  form.set('file', new Blob([text], { type: 'text/plain' }), 'letter.txt');
  return call('/inbox', { method: 'POST', body: form });
}

/** Adds a document without the upload route, so no real reading starts in the background. */
async function insertItem(text: string) {
  const id = randomUUID();
  const key = `${HOUSEHOLD}/${id}.txt`;
  const data = Buffer.from(text);
  await saveFile(key, data);
  await admin.query(`SELECT set_config('app.user_id', $1, false)`, [SARA]);
  await admin.query(
    `INSERT INTO usra.inbox_items (id, household_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
     VALUES ($1, $2, $3, 'app_upload', $4, 'text/plain', $5, $6)`, [id, HOUSEHOLD, SARA, key, data.length, sha256(data)]);
  return id;
}

before(async () => {
  token = randomBytes(32).toString('base64url');
  await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`,
    [createHash('sha256').update(token).digest(), SARA]);
});
after(async () => {
  await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [createHash('sha256').update(token).digest()]);
  await admin.end();
  await closeDb();
});

test('read, ask whose it is, check, file, then remove', async () => {
  const id = await insertItem(`Test letter ${randomBytes(8).toString('hex')}`);

  // Read with a fixed reading that names nobody: Usra must ask.
  await readDocument(id, SARA, async () => reading(null));
  let doc = (await call(`/inbox/${id}`)).body;
  assert.equal(doc.state, 'owner');
  assert.equal(doc.findings.length, 3);
  assert.equal(doc.findings[0].quote, 'Clinic 4, 3:30 pm');

  // Filing before saying whose it is is refused.
  assert.equal((await call(`/inbox/${id}/file`, { method: 'POST', json: { choices: [] } })).status, 400);

  assert.equal((await call(`/inbox/${id}`, { method: 'PATCH', json: { personId: OMAR } })).status, 200);
  doc = (await call(`/inbox/${id}`)).body;
  assert.equal(doc.state, 'review');
  assert.equal(doc.personId, OMAR);

  // Keep two (one corrected), leave one out.
  const [appt, dental, other] = ['Eyesight check', 'Dental check-up', 'Not for the record'].map((l) => doc.findings.find((f: any) => f.label === l));
  const filed = await call(`/inbox/${id}/file`, { method: 'POST', json: { choices: [
    { id: appt.id, keep: true, place: 'Clinic 5' },
    { id: dental.id, keep: true },
    { id: other.id, keep: false },
  ] } });
  assert.equal(filed.status, 200, JSON.stringify(filed.body));
  assert.deepEqual(filed.body, { facts: 2, events: 2 });

  doc = (await call(`/inbox/${id}`)).body;
  assert.equal(doc.state, 'filed');
  assert.equal(doc.canMove, false);
  const event = (await call(`/events/${doc.findings.find((f: any) => f.label === 'Eyesight check').eventId}`)).body;
  assert.equal(event.place, 'Clinic 5', 'the correction is what lands in the calendar');
  assert.equal(event.time, '15:30');
  const due = (await call(`/events/${doc.findings.find((f: any) => f.label === 'Dental check-up').eventId}`)).body;
  assert.match(due.title, /recommended/);
  const marks = (await admin.query(
    `SELECT f.value->>'label' AS label, f.value_edited_at IS NOT NULL AS edited FROM usra.passport_facts f
     JOIN usra.extracted_items e ON e.id = f.extracted_item_id WHERE e.inbox_item_id = $1 ORDER BY 1`, [id])).rows;
  assert.deepEqual(marks, [{ label: 'Dental check-up', edited: false }, { label: 'Eyesight check', edited: true }], 'only the corrected one is marked');

  // Already filed: moving is refused, filing again is refused.
  assert.equal((await call(`/inbox/${id}`, { method: 'PATCH', json: { personId: SARA_PERSON } })).status, 400);
  assert.equal((await call(`/inbox/${id}/file`, { method: 'POST', json: { choices: [] } })).status, 400);

  // Remove: gone from the Inbox, its calendar entries cancelled.
  assert.equal((await call(`/inbox/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await call(`/inbox/${id}`)).status, 404);
  assert.equal((await call(`/events/${event.id}`)).body.status, 'cancelled');
});

test('the same file twice is spotted', async () => {
  const text = `Duplicate ${randomBytes(8).toString('hex')}`;
  const first = await upload(text);
  const second = await upload(text);
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicateOf, first.body.id);
  await call(`/inbox/${first.body.id}`, { method: 'DELETE' });
});

test('only photos, PDFs and text are accepted', async () => {
  const form = new FormData();
  form.set('file', new Blob(['x'], { type: 'application/zip' }), 'a.zip');
  assert.equal((await call('/inbox', { method: 'POST', body: form })).status, 400);
});

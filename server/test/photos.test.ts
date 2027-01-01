// The demo's document photos (db/seed/photos) and the written-down readings of its samples (src/samples.ts).
// Fake mode as on the public demo, in this process only, so nothing here calls Claude.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.USRA_FAKE_CLAUDE = '1';
process.env.USRA_DEMO_CODES = '1';
const { app } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { asUser, closeDb } = await import('../src/db.ts');
const { demoDocuments } = await import('../src/demo-documents.ts');
const { demoPhoto, photoDir } = await import('../src/demo-photos.ts');
const { wrongWeekdays } = await import('../src/dates.ts');
const { searchDocuments } = await import('../src/rag/index.ts');
const { readings, samples } = await import('../src/samples.ts');
const { deleteStored } = await import('../src/storage.ts');
const { createHash, randomBytes } = await import('node:crypto');
const pg = (await import('pg')).default;
const { readFile } = await import('node:fs/promises');
const path = (await import('node:path')).default;

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const token = randomBytes(32).toString('base64url'), hash = createHash('sha256').update(token).digest();
const added: string[] = [];
await admin.query(`INSERT INTO usra.sessions (user_id, token_sha256, expires_at) VALUES ($1, $2, now() + interval '10 minutes')`, [SARA, hash]);
after(async () => {
  for (const id of added) {
    const r = await admin.query(`DELETE FROM usra.inbox_items WHERE id = $1 RETURNING object_key`, [id]);
    if (r.rows[0]) await deleteStored(r.rows[0].object_key);
  }
  await admin.query(`DELETE FROM usra.sessions WHERE token_sha256 = $1`, [hash]);
  await admin.end();
  await closeDb();
});
const call = async (path: string, init: RequestInit = {}) => {
  const r = await app.request(path, { ...init, headers: { authorization: `Bearer ${token}`, ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}) } });
  return { status: r.status, body: (await r.json()) as any };
};
const settled = async (id: string) => {
  for (let i = 0; i < 80; i++) {
    const { body } = await call(`/inbox/${id}`), item = body.item ?? body;
    if (item.state !== 'reading') return item;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('still reading');
};

test('every demo document has its saved photo, made from the words the app uses', async () => {
  const said = JSON.parse(await readFile(path.join(photoDir, 'texts.json'), 'utf8'));
  const all = [...demoDocuments.map((d) => [d.key, d.text]), ...Object.entries(samples).map(([id, s]) => [id, s.text])];
  assert.equal(all.length, 13);
  for (const [key, text] of all) {
    const photo = await demoPhoto(key);
    assert.deepEqual([...photo.subarray(0, 3)], [0xff, 0xd8, 0xff], `${key} is a JPEG`);
    assert.equal(said[key], createHash('sha256').update(text).digest('hex'), `${key}: the text changed since its photo was made (npm run demo:photos)`);
    assert.deepEqual(wrongWeekdays(text, '2027-01-03'), [], key);
  }
});

test('each sample’s findings quote it word for word', () => {
  for (const [id, r] of Object.entries(readings))
    for (const f of r.found) assert.ok(samples[id as keyof typeof samples].text.includes(f.source_quote), `${id}: ${f.source_quote}`);
});

test('without Claude, a sample photo still shows what it says and can be searched', async () => {
  const { status, body } = await call('/inbox/sample', { method: 'POST', body: JSON.stringify({ sample: 'renewal' }) });
  if (body.duplicateOf) return;   // already added by hand on this database
  assert.equal(status, 201);
  added.push(body.id);
  const item = await settled(body.id);
  assert.equal(item.state, 'review');
  assert.equal(item.title, 'Renewal notice, Doha Health Plus');
  assert.equal(item.findings.length, 2);
  assert.equal((await call('/inbox/sample', { method: 'POST', body: JSON.stringify({ sample: 'renewal' }) })).body.duplicateOf, body.id);
  const found = await asUser(SARA, (db) => searchDocuments(db, 'policy DHP-FAM-20419 renews', 8, 'keyword'));
  assert.ok(found.some((p) => p.title === item.title));
});

test('on the public demo, a visitor’s own photo is kept and honestly not read', async () => {
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(randomBytes(200))], { type: 'image/png' }), 'mine.png');
  const { body } = await call('/inbox', { method: 'POST', body: form });
  added.push(body.id);
  const item = await settled(body.id);
  assert.equal(item.state, 'problem');
  assert.match(item.note, /doesn’t read your own files/);
});

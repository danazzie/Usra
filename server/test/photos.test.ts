// The demo's document photos (src/photos) and the written-down readings of its samples (src/samples.ts).
// Fake mode as on the public demo, in this process only, so nothing here calls Claude.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.USRA_FAKE_CLAUDE = '1';
process.env.USRA_DEMO_CODES = '1';
const { app } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { asUser, closeDb } = await import('../src/db.ts');
const { demoDocuments } = await import('../src/demo-documents.ts');
const { photoOf } = await import('../src/photos/index.ts');
const { searchDocuments } = await import('../src/rag/index.ts');
const { readings, samples } = await import('../src/samples.ts');
const { deleteStored } = await import('../src/storage.ts');
const { createHash, randomBytes } = await import('node:crypto');
const pg = (await import('pg')).default;
const sharp = (await import('sharp')).default;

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

test('every demo document fits its page and becomes a photo, the same one each time', async () => {
  const today = '2027-09-20';   // long month and weekday names
  const all = [...demoDocuments(today).map((d) => [d.key, d.text]), ...Object.entries(samples).map(([id, s]) => [id, s.text(today)])];
  for (const [key, text] of all) {
    const photo = await photoOf(key, text), info = await sharp(photo).metadata();
    assert.equal(info.format, 'jpeg', key);
    assert.ok(info.width! >= 1200 && info.height! >= 1200, key);
    assert.ok(photo.length < 600_000, `${key}: ${photo.length}`);
  }
  // Another document in between clears nothing: the same words give the same bytes.
  const text = samples.renewal.text('2027-09-21');
  assert.ok((await photoOf('renewal', text)).equals(await photoOf('renewal', text)));
});

test('each sample’s findings quote it word for word, on any day', () => {
  for (const today of ['2027-01-01', '2027-02-28', '2028-02-29', '2027-12-31'])
    for (const [id, r] of Object.entries(readings))
      for (const f of r.found(today)) assert.ok(samples[id as keyof typeof samples].text(today).includes(f.source_quote), `${id}: ${f.source_quote}`);
});

test('without Claude, a sample photo still shows what it says and can be searched', async () => {
  const { status, body } = await call('/inbox/sample', { method: 'POST', body: JSON.stringify({ sample: 'renewal' }) });
  if (body.duplicateOf) return;   // added by hand on this database today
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
  const own = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: added.length, g: 90, b: Date.now() % 255 } } }).png().toBuffer();
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(Buffer.concat([own, randomBytes(8)]))], { type: 'image/png' }), 'mine.png');
  const { body } = await call('/inbox', { method: 'POST', body: form });
  added.push(body.id);
  const item = await settled(body.id);
  assert.equal(item.state, 'problem');
  assert.match(item.note, /doesn’t read your own files/);
});

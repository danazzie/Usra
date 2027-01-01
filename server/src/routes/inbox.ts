import { randomUUID } from 'node:crypto';

import { Hono } from 'hono';
import { z } from 'zod';

import { readDocument } from '../agents/reader.ts';
import type { AuthEnv } from '../auth.ts';
import { addDays } from '../dates.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { can, listPeople } from '../people.ts';
import { demoPhoto } from '../demo-photos.ts';
import { samples, type SampleId } from '../samples.ts';
import { afterReply } from '../background.ts';
import { deleteStored, extensionFor, fileLink, saveFile, sha256 } from '../storage.ts';
import { documentGroup, documentLabel, foundKinds } from '../record-groups.ts';
import { localDate } from './week.ts';

export const inboxRoutes = new Hono<AuthEnv>();

const MAX_BYTES = 15 * 1024 * 1024;
const uuid = z.uuid();

/** Where each kind of finding goes once the person files it. */
const calendarKind: Record<string, string> = {
  appointment: 'appointment', visit: 'appointment', check_up: 'follow_up', referral: 'follow_up', renewal: 'renewal', order: 'delivery',
};

type Row = Record<string, any>;

export async function myHousehold(db: Db, userId: string) {
  const r = await db.query(
    `SELECT h.id, h.timezone FROM usra.households h
     JOIN usra.household_members m ON m.household_id = h.id AND m.user_id = $1 ORDER BY m.created_at LIMIT 1`, [userId]);
  if (!r.rows[0]) throw bad('Set up your family first.');
  return r.rows[0] as { id: string; timezone: string };
}

const summaryColumns = `
  i.id, i.person_id, i.title, i.original_filename, i.content_type, i.source_channel, i.status, i.status_reason,
  ${foundKinds}, i.medical_field, to_char(i.document_date, 'YYYY-MM-DD') AS document_date, i.created_at, i.updated_at,
  (SELECT count(*) FROM usra.extracted_items e WHERE e.inbox_item_id = i.id)::int AS found_count,
  (SELECT count(*) FROM usra.extracted_items e WHERE e.inbox_item_id = i.id AND 'recommended' = ANY (e.flags))::int AS recommended_count`;

const summary = (r: Row, tz: string) => ({
  id: r.id,
  personId: r.person_id,
  title: r.title ?? r.original_filename?.replace(/\.[a-z0-9]{2,4}$/i, '') ?? 'Document',
  contentType: r.content_type,
  channel: r.source_channel,
  group: documentGroup(r.found_kinds),
  groupLabel: documentLabel(r.found_kinds),
  /** reading = Usra is on it; problem = it stopped, with a reason; owner = asks whose it is; review = check it; filed. */
  state: r.status === 'reading' ? 'reading'
    : r.status === 'received' ? (r.status_reason ? 'problem' : 'reading')
    : r.status === 'needs_owner' ? 'owner'
    : r.status === 'needs_review' ? 'review' : 'filed',
  note: r.status_reason,
  documentDate: r.document_date,
  addedOn: localDate(r.created_at, tz),
  found: r.found_count,
  recommended: r.recommended_count,
});

inboxRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const h = await myHousehold(db, userId);
    const r = await db.query(
      `SELECT ${summaryColumns} FROM usra.inbox_items i
       WHERE i.status <> 'rejected' ORDER BY i.created_at DESC LIMIT 200`);
    return { items: r.rows.map((row) => summary(row, h.timezone)) };
  }));
});

/** Stores the file, refuses an exact copy, and starts reading in the background. */
export async function addDocument(userId: string, file: { data: Buffer; type: string; name: string | null }, channel: string, personId: string | null) {
  if (!extensionFor[file.type]) throw bad('Usra can read photos (JPEG, PNG, WebP), PDFs, Word files and web pages.');
  if (file.data.length === 0) throw bad('That file is empty.');
  if (file.data.length > MAX_BYTES) throw bad('That file is over 15 MB. Try a smaller photo or fewer pages.');
  const hash = sha256(file.data);

  const result = await asUser(userId, async (db) => {
    const h = await myHousehold(db, userId);
    if (personId) {
      const person = (await listPeople(db, userId)).find((p) => p.id === personId);
      if (!person || !can(person, 'view_documents')) throw bad('You can’t add documents for that person.');
    }
    const same = await db.query(
      `SELECT id FROM usra.inbox_items WHERE household_id = $1 AND content_sha256 = $2 AND status <> 'rejected' LIMIT 1`, [h.id, hash]);
    if (same.rows[0]) return { duplicateOf: same.rows[0].id as string };

    const id = randomUUID();
    const objectKey = `${h.id}/${id}.${extensionFor[file.type]}`;
    await saveFile(objectKey, file.data);
    try {
      await db.query(
        `INSERT INTO usra.inbox_items (id, household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type,
                                       byte_size, content_sha256, original_filename)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, h.id, personId, userId, channel, objectKey, file.type, file.data.length, hash, file.name?.slice(0, 255) ?? null]);
      await db.query(
        `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
         VALUES ($1, 'user', $2, $3, 'inbox.added', 'inbox_item', $4)`, [h.id, userId, personId, id]);
    } catch (error) {
      await deleteStored(objectKey);
      throw error;
    }
    return { id };
  });
  if ('id' in result && result.id) await afterReply(() => readDocument(result.id, userId));
  return result;
}

inboxRoutes.post('/', async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) throw bad('Choose a file to add.');
  const personId = typeof body.personId === 'string' && uuid.safeParse(body.personId).success ? body.personId : null;
  const channel = body.channel === 'camera' ? 'camera' : 'app_upload';
  const type = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  const result = await addDocument(c.get('userId'), { data: Buffer.from(await file.arrayBuffer()), type, name: file.name || null }, channel, personId);
  return c.json(result, 'id' in result ? 201 : 200);
});

/** The made-up demo documents go through the same reading as a real upload. */
inboxRoutes.post('/sample', async (c) => {
  const parsed = z.object({ sample: z.enum(Object.keys(samples) as [SampleId, ...SampleId[]]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Unknown sample.');
  const sample = samples[parsed.data.sample];
  const userId = c.get('userId');
  const result = await addDocument(userId, { data: await demoPhoto(parsed.data.sample), type: 'image/jpeg', name: sample.filename }, 'app_upload', null);
  return c.json(result, 'id' in result ? 201 : 200);
});

inboxRoutes.get('/samples', (c) =>
  c.json({ samples: Object.entries(samples).map(([id, s]) => ({ id, label: s.label })) }));

/**
 * IN9: find a document by its title, by what Usra found in it, or by the words inside. Keywords only,
 * so it is instant and costs nothing. Row-level security decides which documents it can see.
 */
inboxRoutes.get('/search', async (c) => {
  const userId = c.get('userId');
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return c.json({ items: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  // Every word must be there; the last may be half typed ("amlo").
  const words = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w, i, all) => (i === all.length - 1 ? `${w}:*` : w)).join(' & ');
  return c.json(await asUser(userId, async (db) => {
    const h = await myHousehold(db, userId);
    const r = await db.query(
      `SELECT ${summaryColumns}, CASE WHEN found.words ILIKE $1 THEN found.words ELSE coalesce(inside.words, found.words) END AS snippet
       FROM usra.inbox_items i
       LEFT JOIN LATERAL (
         SELECT e.source_quote AS words FROM usra.extracted_items e
         WHERE e.inbox_item_id = i.id AND (e.payload->>'label' ILIKE $1 OR e.payload->>'details' ILIKE $1 OR e.source_quote ILIKE $1)
         ORDER BY (e.source_quote ILIKE $1) DESC LIMIT 1) found ON true
       LEFT JOIN LATERAL (
         SELECT ts_headline('english', c.content, to_tsquery('english', $2), 'StartSel="", StopSel="", MaxFragments=1, MaxWords=18, MinWords=8') AS words
         FROM usra.document_chunks c WHERE $2 <> '' AND c.inbox_item_id = i.id AND c.search_tsv @@ to_tsquery('english', $2)
         ORDER BY ts_rank_cd(c.search_tsv, to_tsquery('english', $2)) DESC LIMIT 1) inside ON true
       WHERE i.status <> 'rejected'
         AND (coalesce(i.title, '') ILIKE $1 OR coalesce(i.original_filename, '') ILIKE $1 OR found.words IS NOT NULL OR inside.words IS NOT NULL)
       ORDER BY (coalesce(i.title, '') ILIKE $1) DESC, i.document_date DESC NULLS LAST, i.created_at DESC LIMIT 20`, [like, words]);
    return { items: r.rows.map((row) => ({ ...summary(row, h.timezone), snippet: row.snippet?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null })) };
  }));
});

const findingOut = (e: Row) => ({
  id: e.id,
  kind: e.kind,
  ...e.payload,
  quote: e.source_quote,
  page: e.source_page,
  confidence: Number(e.confidence),
  flags: e.flags as string[],
  status: e.review_status,
});

inboxRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  return c.json(await asUser(userId, async (db) => {
    const h = await myHousehold(db, userId);
    const r = await db.query(`SELECT ${summaryColumns}, i.content_sha256, i.file_deleted_at, i.language, i.translation, i.translation_checked_at FROM usra.inbox_items i WHERE i.id = $1 AND i.status <> 'rejected'`, [id]);
    const item = r.rows[0];
    if (!item) throw notFound();
    const findings = (await db.query(
      `SELECT * FROM usra.extracted_items WHERE inbox_item_id = $1 ORDER BY (payload->>'date') NULLS LAST, created_at`, [id])).rows;

    // What filing created, so the app can link to it.
    const events = (await db.query(
      `SELECT t.id, t.source_extracted_item_id, t.status FROM usra.timeline_events t
       JOIN usra.extracted_items e ON e.id = t.source_extracted_item_id WHERE e.inbox_item_id = $1`, [id])).rows;
    const people = (await listPeople(db, userId)).filter((p) => can(p, 'view_documents'));
    // Another language: each finding's own words, next to the same line in English.
    const lines = (item.translation ?? []) as { original: string; english: string }[];
    const inEnglish = (quote: string) => lines.find((l) => l.original.includes(quote) || quote.includes(l.original))?.english ?? null;
    const approved = findings.some((f) => f.review_status === 'approved');
    return {
      ...summary(item, h.timezone),
      language: item.language as string, translation: item.translation as { original: string; english: string }[] | null, translationChecked: !!item.translation_checked_at,
      file: item.file_deleted_at ? null : fileLink(id, userId),
      findings: findings.map((f) => ({ ...findingOut(f), quoteEnglish: inEnglish(f.source_quote), eventId: events.find((e) => e.source_extracted_item_id === f.id)?.id ?? null })),
      owners: people.map((p) => ({ id: p.id, name: p.name, label: p.label })),
      canMove: !approved,
    };
  }));
});

/** Read it again, after a problem or a reading that never finished. */
inboxRoutes.post('/:id/read', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  await asUser(userId, async (db) => {
    const r = await db.query(`SELECT status, updated_at FROM usra.inbox_items WHERE id = $1`, [id]);
    const row = r.rows[0];
    if (!row) throw notFound();
    const stuck = row.status === 'reading' && Date.now() - new Date(row.updated_at).getTime() > 3 * 60_000;
    if (row.status !== 'received' && !stuck) throw bad('Usra has already read this one.');
    if (stuck) await db.query(`UPDATE usra.inbox_items SET status = 'received' WHERE id = $1`, [id]);
  });
  await afterReply(() => readDocument(id, userId));
  return c.json({ ok: true });
});

/** Whose document this is (IN: ask whose it is; move before filing). */
inboxRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const parsed = z.object({ personId: z.uuid().optional(), title: z.string().trim().min(1).max(200).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!uuid.safeParse(id).success) throw notFound();
  if (!parsed.success) throw bad('Nothing to change.');
  await asUser(userId, async (db) => {
    const r = await db.query(`SELECT household_id, person_id, status FROM usra.inbox_items WHERE id = $1 AND status <> 'rejected'`, [id]);
    const item = r.rows[0];
    if (!item) throw notFound();
    if (parsed.data.title) await db.query(`UPDATE usra.inbox_items SET title = $2 WHERE id = $1`, [id, parsed.data.title]);
    const to = parsed.data.personId;
    if (to && to !== item.person_id) {
      const person = (await listPeople(db, userId)).find((p) => p.id === to);
      if (!person || !can(person, 'view_documents')) throw bad('You can’t file documents for that person.');
      const approved = await db.query(`SELECT 1 FROM usra.extracted_items WHERE inbox_item_id = $1 AND review_status = 'approved' LIMIT 1`, [id]);
      if (approved.rows[0]) throw bad('This is already in their record. Remove it, then add it again for the right person.');
      if (item.status === 'filed') await db.query(`UPDATE usra.inbox_items SET status = 'needs_review' WHERE id = $1`, [id]);
      await db.query(`UPDATE usra.inbox_items SET person_id = $2 WHERE id = $1`, [id, to]);
      await db.query(`UPDATE usra.extracted_items SET person_id = $2 WHERE inbox_item_id = $1 AND review_status = 'pending'`, [id, to]);
      if (item.status === 'needs_owner') await db.query(`UPDATE usra.inbox_items SET status = 'needs_review' WHERE id = $1`, [id]);
      if (item.status === 'filed') await db.query(`UPDATE usra.inbox_items SET status = 'filed' WHERE id = $1`, [id]);
      await db.query(
        `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
         VALUES ($1, 'user', $2, $3, 'inbox.owner_set', 'inbox_item', $4)`, [item.household_id, userId, to, id]);
    }
  });
  return c.json({ ok: true });
});

const Choice = z.object({
  id: z.uuid(),
  keep: z.boolean(),
  /** What the person corrected. Saved to the record; the original reading stays as it was. */
  label: z.string().trim().min(1).max(200).optional(),
  date: z.iso.date().nullable().optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  place: z.string().trim().max(300).nullable().optional(),
  details: z.string().trim().max(2000).nullable().optional(),
});

/** IN: check and correct, then file. Only what the person keeps is saved. */
inboxRoutes.post('/:id/file', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  const parsed = z.object({ choices: z.array(Choice).max(100), calendar: z.boolean().default(true), translationChecked: z.boolean().default(false) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Something in your changes isn’t right. Check the dates and times.');

  const created = await asUser(userId, async (db) => {
    const r = await db.query(
      `SELECT i.household_id, i.person_id, i.status, i.medical_field, i.translation IS NOT NULL AND i.translation_checked_at IS NULL AS unchecked, to_char(i.document_date, 'YYYY-MM-DD') AS document_date, h.timezone
       FROM usra.inbox_items i JOIN usra.households h ON h.id = i.household_id WHERE i.id = $1`, [id]);
    const item = r.rows[0];
    if (!item) throw notFound();
    if (item.status !== 'needs_review') throw bad(item.status === 'needs_owner' ? 'Say who this is for first.' : 'This one is already filed.');
    const person = (await listPeople(db, userId)).find((p) => p.id === item.person_id);
    if (!person || !can(person, 'manage_timeline')) throw bad(`Only someone who manages ${person?.name ?? 'their'} record can file this.`);

    if (item.unchecked) {
      if (!parsed.data.translationChecked) throw bad('Compare the English with the original first, or ask someone who reads it.');
      await db.query(`UPDATE usra.inbox_items SET translation_checked_at = now(), translation_checked_by_user_id = $2 WHERE id = $1`, [id, userId]);
    }
    const pending = (await db.query(`SELECT * FROM usra.extracted_items WHERE inbox_item_id = $1 AND review_status = 'pending'`, [id])).rows;
    const today = localDate(new Date(), item.timezone);
    let events = 0, facts = 0;
    for (const f of pending) {
      const choice = parsed.data.choices.find((ch) => ch.id === f.id);
      const keep = choice?.keep ?? false;
      await db.query(
        `UPDATE usra.extracted_items SET person_id = $2, review_status = $3, reviewed_by_user_id = $4, reviewed_at = now() WHERE id = $1`,
        [f.id, item.person_id, keep ? 'approved' : 'rejected', userId]);
      if (!keep) continue;

      const p = f.payload as Row;
      const value: Row = {
        label: choice?.label ?? p.label,
        date: choice?.date !== undefined ? choice.date : p.date,
        time: choice?.time !== undefined ? choice.time : p.time,
        place: choice?.place !== undefined ? choice.place : p.place,
        details: choice?.details !== undefined ? choice.details : p.details,
      };
      const edited = (['label', 'date', 'time', 'place', 'details'] as const).some((k) => (value[k] ?? null) !== (p[k] ?? null));
      const recommended = (f.flags as string[]).includes('recommended');
      // A recommendation with a deadline ("within 4 weeks") gets its due date from the document date.
      const due = !value.date && recommended && p.due_within_days ? addDays(item.document_date ?? today, p.due_within_days) : null;
      const day = value.date ?? due;

      if (parsed.data.calendar && calendarKind[f.kind] && day && (day >= today || recommended)) {
        const title = recommended && !value.date ? `${value.label} (recommended)` : value.label;
        await db.query(
          `INSERT INTO usra.timeline_events (household_id, person_id, kind, title, notes, location, starts_at, ends_at, all_day,
                                             timezone, status, source_extracted_item_id, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6,
                   (($7::date + coalesce($8::time, '09:00'::time)) AT TIME ZONE $11),
                   CASE WHEN $9::time IS NULL THEN NULL ELSE ($7::date + $9::time) AT TIME ZONE $11 END,
                   $8::time IS NULL, $11, 'scheduled', $10, $12)`,
          [item.household_id, item.person_id, calendarKind[f.kind], title.slice(0, 200),
           [recommended ? `Recommended by the document${due ? `, by ${due}` : ''}.` : null, value.details].filter(Boolean).join(' ').slice(0, 2000) || null,
           value.place?.slice(0, 300) ?? null, day, value.time ?? null, p.end_time && value.time ? p.end_time : null, f.id, item.timezone, userId]);
        events++;
      }
      // Everything kept is also part of the person's record, with its source.
      const factKind = f.kind === 'order' ? 'order' : f.kind;
      await db.query(
        `INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id,
                                          origin, medical_field, occurred_on, value_edited_at, result_type)
         VALUES ($1, $2, $3, $4, $5, $6, 'document', $7, $8, $9, $10)`,
        [item.household_id, item.person_id, f.id, factKind,
         // Saved as read unless the person changed something: the database marks a fact as corrected when it differs from the reading.
         edited ? { ...p, ...value } : p,
         userId, f.medical_field ?? item.medical_field, value.date ?? item.document_date, edited ? new Date() : null,
         f.kind === 'test_result' ? f.result_type : null]);
      facts++;
    }
    await db.query(`UPDATE usra.inbox_items SET status = 'filed' WHERE id = $1`, [id]);
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id, details)
       VALUES ($1, 'user', $2, $3, 'inbox.filed', 'inbox_item', $4, $5)`,
      [item.household_id, userId, item.person_id, id, { kept: facts, calendar: events, left_out: pending.length - facts }]);
    return { facts, events };
  });
  return c.json(created);
});

/** IN: remove. Its records are archived and calendar entries cancelled; the file is deleted. */
inboxRoutes.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) throw notFound();
  const objectKey = await asUser(userId, async (db) => {
    const r = await db.query(`SELECT household_id, person_id, status, object_key FROM usra.inbox_items WHERE id = $1 AND status <> 'rejected'`, [id]);
    const item = r.rows[0];
    if (!item) throw notFound();
    await db.query(
      `UPDATE usra.passport_facts SET status = 'archived', archived_at = now()
       WHERE status = 'active' AND extracted_item_id IN (SELECT id FROM usra.extracted_items WHERE inbox_item_id = $1)`, [id]);
    await db.query(
      `UPDATE usra.timeline_events SET status = 'cancelled'
       WHERE status = 'scheduled' AND source_extracted_item_id IN (SELECT id FROM usra.extracted_items WHERE inbox_item_id = $1)`, [id]);
    if (item.status === 'filed') await db.query(`UPDATE usra.inbox_items SET status = 'needs_review' WHERE id = $1`, [id]);
    if (item.status === 'reading') await db.query(`UPDATE usra.inbox_items SET status = 'received' WHERE id = $1`, [id]);
    await db.query(`UPDATE usra.inbox_items SET status = 'rejected', status_reason = 'Removed by the family', file_deleted_at = now() WHERE id = $1`, [id]);
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
       VALUES ($1, 'user', $2, $3, 'inbox.removed', 'inbox_item', $4)`, [item.household_id, userId, item.person_id, id]);
    return item.object_key as string;
  });
  await deleteStored(objectKey);
  return c.json({ ok: true });
});

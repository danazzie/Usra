// Indexes documents that were read before RAG existed (or re-indexes all of them after the chunking
// changes). No Claude: the text comes from the stored file, or for photos from the saved reading.
//   npm run rag:backfill            only documents with no chunks
//   npm run rag:backfill -- --all   every document
import pg from 'pg';

import { config } from '../config.ts';
import { asAgent, closeDb } from '../db.ts';
import { readStored } from '../storage.ts';
import { chunksFor, embedChunks, hasTextLayer, parsePages, saveChunks } from './index.ts';

const all = process.argv.includes('--all');
// Listing runs as the database owner (it spans households); every write runs as the agent, for the uploader.
const pool = new pg.Client({ ...config.pg, user: 'postgres' });
await pool.connect();
const { rows: items } = await pool.query(
  `SELECT i.id, i.household_id, i.person_id, i.uploaded_by_user_id, i.object_key, i.content_type, i.title, i.document_date::text
     FROM usra.inbox_items i
    WHERE i.status NOT IN ('received', 'rejected') AND i.title IS NOT NULL
      AND ($1 OR NOT EXISTS (SELECT 1 FROM usra.document_chunks c WHERE c.inbox_item_id = i.id))`, [all]);

for (const item of items) {
  const found = (await pool.query(
    `SELECT payload, source_quote, source_page FROM usra.extracted_items WHERE inbox_item_id = $1 ORDER BY created_at`, [item.id])).rows;
  const reading = {
    title: item.title, summary: item.title, document_date: item.document_date,
    items: found.map((r: { payload: Record<string, string | null>; source_quote: string; source_page: number }) => ({ label: r.payload.label ?? '', details: r.payload.details ?? null, date: r.payload.date ?? null, time: r.payload.time ?? null,
      place: r.payload.place ?? null, source_quote: r.source_quote, source_page: r.source_page })),
  };
  const pages = hasTextLayer(item.content_type) ? await parsePages(item.content_type, await readStored(item.object_key)).catch(() => []) : [];
  const chunks = await embedChunks(chunksFor(pages, reading));
  const saved = await asAgent(item.uploaded_by_user_id, (db) => saveChunks(db, item, chunks));
  console.log(`${item.title.slice(0, 50).padEnd(50)} ${saved} chunks`);
}
console.log(`${items.length} documents indexed.`);
await pool.end();
await closeDb();

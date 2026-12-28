// Retrieval eval (course spec 3.2 and 3.3): no Claude, so it costs nothing.
//   npm run evals:rag
// Indexes the 15 sample documents into the scratch database (usra_eval) the way the app does, as
// Sara's uploads, then asks the 32 questions in rag-golden.json as Sara, through row-level security.
// Compared: chunk size (400 / 900 / 1500 characters) × search (vector / keyword / hybrid).
// Photos (doc-04, doc-05, doc-13) have no text layer: their chunks come from Claude's saved reading,
// as in the app. The utility bill (doc-14) is not a health document, so the app never indexes it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { config } from '../src/config.ts';
import { asUser, closeDb } from '../src/db.ts';
import { chunksFor, embedChunks, hasTextLayer, parsePages, searchDocuments, type SearchMode } from '../src/rag/index.ts';
import { asVector, EMBEDDING_MODEL } from '../src/rag/embed.ts';

if (process.env.USRA_DB !== 'usra_eval') { console.error('Run through `npm run evals:rag` so the scratch database is used.'); process.exit(1); }

const here = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.join(here, 'documents');
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const MAMA = '5a5a0000-0000-4000-8000-000000000002';
const HOUSEHOLD = '5a5a0000-0000-4000-8000-0000000000aa';
const K = 4;   // the chat is given 4 passages
const SIZES = [400, 900, 1500];
const MODES: SearchMode[] = ['vector', 'keyword', 'hybrid'];

type Case = { id: string; style: 'exact' | 'paraphrase'; question: string; docs: string[]; contains: string[] };
const { cases } = JSON.parse(readFileSync(path.join(here, 'rag-golden.json'), 'utf8')) as { cases: Case[] };

// Claude's readings of the documents, saved by the document evals (used for titles, and for the photos' text).
const resultsDir = path.join(here, 'results');
const readingsFile = readdirSync(resultsDir).filter((f) => f.startsWith('documents · reader-2026-12-28b-') && !f.includes('judge')).sort().at(-1)!;
const readings = new Map((JSON.parse(readFileSync(path.join(resultsDir, readingsFile), 'utf8')).rows as { id: string; output: any }[]).map((r) => [r.id, r.output]));

const typeOf = (f: string) => (f.endsWith('.pdf') ? 'application/pdf' : f.endsWith('.png') ? 'image/png' : 'image/jpeg');
const files = readdirSync(DOCS).filter((f) => /^\d\d_/.test(f)).sort();

execFileSync('bash', [path.join(here, '../../scripts/db.sh'), 'reset'], { env: { ...process.env, USRA_DB: 'usra_eval' }, stdio: ['ignore', 'ignore', 'inherit'] });
const admin = new pg.Client({ ...config.pg, user: 'postgres' });
await admin.connect();

// One inbox item per document, uploaded by Sara and not yet filed to anyone (only she may see it).
// The free plan's monthly document quota would stop at a few, so triggers are off on this admin connection.
await admin.query(`SET session_replication_role = replica`);
const itemOf = new Map<string, string>();
for (const f of files) {
  const docId = `doc-${f.slice(0, 2)}`;
  const reading = readings.get(docId);
  if (!reading?.is_health_document) continue;
  const id = (await admin.query(
    `INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256, original_filename, title, status)
     VALUES ($1, NULL, $2, 'app_upload', $3, $4, 1, sha256(convert_to($3, 'UTF8')), $3, $5, 'needs_owner') RETURNING id`,
    [HOUSEHOLD, SARA, `${HOUSEHOLD}/eval-${f}`, typeOf(f), reading.title])).rows[0].id as string;
  itemOf.set(id, docId);
}
const docIdOf = (inboxItemId: string) => itemOf.get(inboxItemId);

async function indexAll(size: number) {
  await admin.query(`DELETE FROM usra.document_chunks`);
  let n = 0;
  for (const [itemId, docId] of itemOf) {
    const f = files.find((x) => x.startsWith(docId.slice(4) + '_'))!;
    const pages = hasTextLayer(typeOf(f)) ? await parsePages(typeOf(f), readFileSync(path.join(DOCS, f))) : [];
    const chunks = await embedChunks(chunksFor(pages, readings.get(docId), size));
    for (const [i, c] of chunks.entries()) {
      await admin.query(
        `INSERT INTO usra.document_chunks (household_id, inbox_item_id, person_id, chunk_index, page, content, embedding, embedding_model)
         VALUES ($1, $2, NULL, $3, $4, $5, $6::public.vector, $7)`, [HOUSEHOLD, itemId, i, c.page, c.text, asVector(c.embedding!), EMBEDDING_MODEL]);
    }
    n += chunks.length;
  }
  return n;
}

const rows: Record<string, unknown>[] = [];
const misses: Record<string, string[]> = {};
for (const size of SIZES) {
  const chunks = await indexAll(size);
  for (const mode of MODES) {
    const per: { c: Case; rank: number | null }[] = [];
    for (const c of cases) {
      const found = await asUser(SARA, (db) => searchDocuments(db, c.question, K, mode));
      const rank = found.findIndex((p) => c.docs.includes(docIdOf(p.documentId) ?? '') && c.contains.some((w) => p.text.includes(w)));
      per.push({ c, rank: rank >= 0 ? rank + 1 : null });
    }
    const of = (style?: Case['style']) => per.filter((p) => !style || p.c.style === style);
    const recall = (list: typeof per) => list.filter((p) => p.rank !== null).length / list.length;
    rows.push({
      size, mode, chunks,
      hit_at_1: of().filter((p) => p.rank === 1).length / per.length,
      recall_at_4: recall(of()), recall_exact: recall(of('exact')), recall_paraphrase: recall(of('paraphrase')),
      mrr: per.reduce((s, p) => s + (p.rank ? 1 / p.rank : 0), 0) / per.length,
    });
    misses[`${size}/${mode}`] = per.filter((p) => p.rank === null).map((p) => p.c.id);
  }
}

// Privacy: Mama may not see documents Sara added and hasn't filed to her.
const mamaSees = (await asUser(MAMA, (db) => searchDocuments(db, 'What medicines is he taking?', 10, 'hybrid'))).length;

const pct = (x: unknown) => `${Math.round(Number(x) * 100)}%`.padStart(5);
console.log(`\nRetrieval, ${cases.length} questions, top ${K} passages, ${EMBEDDING_MODEL}`);
console.log('size  mode     chunks  hit@1  recall@4  exact  paraphrase   MRR');
for (const r of rows) console.log(`${String(r.size).padEnd(5)} ${String(r.mode).padEnd(8)} ${String(r.chunks).padStart(6)} ${pct(r.hit_at_1)}  ${pct(r.recall_at_4)}    ${pct(r.recall_exact)}  ${pct(r.recall_paraphrase)}      ${Number(r.mrr).toFixed(2)}`);
console.log(`\nmissed: ${Object.entries(misses).map(([k, v]) => `${k}: ${v.join(',') || '-'}`).join(' | ')}`);
console.log(`privacy: Mama's search over Sara's unfiled documents returned ${mamaSees} passages (must be 0)`);

mkdirSync(resultsDir, { recursive: true });
writeFileSync(path.join(resultsDir, 'rag-retrieval.json'), JSON.stringify({ model: EMBEDDING_MODEL, k: K, questions: cases.length, rows, misses, privacy_mama_sees: mamaSees }, null, 1));
await admin.end();
await closeDb();

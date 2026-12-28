// RAG: storing a document's chunks, and finding the ones that answer a question.
// Storage is pgvector inside the same Postgres as everything else, so a chunk is covered by the
// same row-level security as its document: a search only ever sees what the person asking may see.
import type { Db } from '../db.ts';
import { traceStep } from '../tracing.ts';
import { chunkPages, type Chunk } from './chunk.ts';
import { asVector, embed, EMBEDDING_MODEL } from './embed.ts';
import { hasTextLayer, parsePages, type Page } from './parse.ts';

export { hasTextLayer, parsePages, type Page };

type Reading = { title: string; summary: string; document_date: string | null; items: ReadItem[] };
type ReadItem = { label: string; details: string | null; date: string | null; time: string | null; place: string | null; source_quote: string; source_page: number };

/**
 * The chunks for one document. With a text layer, its own words. A photo or a scan has none, so the
 * chunks are built from Claude's reading of it (multimodal → searchable): one line per item, with the
 * exact quote, packed into chunks page by page.
 */
export function chunksFor(pages: Page[], reading: Reading, target?: number): Chunk[] {
  // Every chunk opens with what document it is from, so "the October discharge letter" can match a
  // chunk that only says "Furosemide 40 mg" (a contextual chunk header).
  // Dates are spelled out ("9 October 2026"): people ask "the October letter", not "2026-10-09".
  const date = reading.document_date && /^\d{4}-\d{2}-\d{2}$/.test(reading.document_date)
    ? new Date(`${reading.document_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  const context = [reading.title, date].filter(Boolean).join(', ');
  const withContext = (chunks: Chunk[]) => chunks.map((c) => ({ ...c, text: `${context}\n${c.text}` }));
  if (pages.some((p) => p.text.length > 40)) return withContext(chunkPages(pages, target));
  const byPage = new Map<number, string[]>();
  for (const i of reading.items) {
    const facts = [i.date, i.time, i.place].filter(Boolean).join(', ');
    const line = `${i.label}${facts ? ` (${facts})` : ''}${i.details ? `: ${i.details}` : ''}. Written: "${i.source_quote}"`;
    byPage.set(i.source_page, [...(byPage.get(i.source_page) ?? []), line]);
  }
  const lines = [...byPage].sort(([a], [b]) => a - b).map(([page, l]) => ({ page, text: l.join('\n') }));
  return withContext(chunkPages(lines.length ? lines : [{ page: 1, text: reading.summary }], target));
}

export type Embedded = Chunk & { embedding: number[] | null };

/** Embeds outside the transaction (it takes a moment). If the model can't load, keyword search still works. */
export async function embedChunks(chunks: Chunk[]): Promise<Embedded[]> {
  try {
    const vectors = await embed(chunks.map((c) => c.text), 'passage');
    return chunks.map((c, i) => ({ ...c, embedding: vectors[i] }));
  } catch (error) {
    console.warn('embedding failed, chunks saved for keyword search only:', (error as Error).message);
    return chunks.map((c) => ({ ...c, embedding: null }));
  }
}

/** Replaces a document's chunks. Run as the agent, acting for the person who added it. */
export async function saveChunks(db: Db, item: { id: string; household_id: string; person_id: string | null }, chunks: Embedded[]) {
  await db.query(`DELETE FROM usra.document_chunks WHERE inbox_item_id = $1`, [item.id]);
  let index = 0;
  for (const c of chunks) {
    await db.query(
      `INSERT INTO usra.document_chunks (household_id, inbox_item_id, person_id, chunk_index, page, content, embedding, embedding_model)
       VALUES ($1, $2, $3, $4, $5, $6, $7::public.vector, $8)`,
      [item.household_id, item.id, item.person_id, index++, Math.max(1, c.page), c.text.slice(0, 8000),
       c.embedding ? asVector(c.embedding) : null, c.embedding ? EMBEDDING_MODEL : null]);
  }
  return index;
}

export type Passage = { id: string; documentId: string; personId: string | null; page: number; text: string; title: string; score: number };
export type SearchMode = 'vector' | 'keyword' | 'hybrid';

const CANDIDATES = 20;

/**
 * Finds the chunks that best answer a question, as the person asking (row-level security applies).
 * vector: meaning (e5 cosine). keyword: Postgres full text, any of the words. hybrid: both lists
 * merged by reciprocal rank fusion (k = 60), so an exact word ("Bisoprolol") and a paraphrase
 * ("my heart tablet") both count. The choice is measured in EVALS.md.
 */
async function searchRun(db: Db, question: string, k = 4, mode: SearchMode = 'hybrid'): Promise<Passage[]> {
  const select = `SELECT c.id, c.inbox_item_id AS "documentId", c.person_id AS "personId", c.page, c.content AS text,
                         coalesce(i.title, i.original_filename, 'Document') AS title
                    FROM usra.document_chunks c JOIN usra.inbox_items i ON i.id = c.inbox_item_id
                   WHERE i.status <> 'rejected'`;
  const ranked: Passage[][] = [];
  if (mode !== 'keyword') {
    // Hybrid carries on with keywords alone when embeddings are off or fail; vector-only does not.
    const q = await embed([question], 'query').then(([v]) => v, (error) => { if (mode === 'vector') throw error; return null; });
    if (q) ranked.push((await db.query(`${select} AND c.embedding IS NOT NULL ORDER BY c.embedding <=> $1::public.vector LIMIT ${CANDIDATES}`, [asVector(q)])).rows);
  }
  if (mode !== 'vector') {
    const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].join(' | ');
    if (words) {
      ranked.push((await db.query(
        `${select} AND c.search_tsv @@ to_tsquery('english', $1)
         ORDER BY ts_rank_cd(c.search_tsv, to_tsquery('english', $1)) DESC LIMIT ${CANDIDATES}`, [words])).rows);
    }
  }
  const score = new Map<string, { p: Passage; s: number }>();
  for (const list of ranked) list.forEach((p, rank) => {
    const e = score.get(p.id) ?? { p, s: 0 };
    e.s += 1 / (60 + rank + 1);
    score.set(p.id, e);
  });
  return [...score.values()].sort((a, b) => b.s - a.s).slice(0, k).map(({ p, s }) => ({ ...p, score: Number(s.toFixed(4)) }));
}

/** Traced as a retriever step: the trace shows exactly which passages Claude was given. */
export const searchDocuments = traceStep(searchRun, {
  name: 'Search documents', run_type: 'retriever',
  processInputs: ({ args }) => ({ question: args[1], k: args[2] ?? 4, mode: args[3] ?? 'hybrid' }),
  processOutputs: (r) => ({ documents: r.outputs.map((p) => ({ type: 'Document', page_content: p.text, metadata: { title: p.title, page: p.page, score: p.score, id: p.id } })) }),
});

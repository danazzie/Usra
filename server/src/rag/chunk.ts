// Chunking (course spec 3.2). Health letters are written in sections ("Medications", "Follow-up",
// "Advice"), and a question is almost always about one section. So chunks follow the document's own
// structure: lines are packed into chunks of about 900 characters (~220 tokens, well inside the
// embedding model's 512-token window) and a new section starts a new chunk. Each chunk starts with
// its section heading, so "Follow-up: ..." stays findable even when the heading was on the line above.
// A section shorter than MIN joins the next one (a letterhead or a two-line diagnosis is not worth a
// chunk of its own, and near-identical letterhead chunks crowded the results).
// Overlap: a chunk that continues a section repeats the last line of the chunk before it.
// The sizes were chosen by measurement: see EVALS.md, "Retrieval".
import type { Page } from './parse.ts';

export type Chunk = { page: number; text: string };

export const TARGET = 900;
const MIN = 200;
const MAX = 1600;

/** Section names that health letters use, in English (Arabic letters are kept whole for now). */
const SECTIONS = /^(discharge |clinical |admission )?(summary|diagnos[ie]s|medications?|medicines?|prescriptions?|follow[- ]?up|plan|advice|instructions?|allergies|results?|investigations|findings|observations|recommendations?|appointments?|next steps?|history|reason for (visit|referral)|care plan|changes?|notes|vital signs|treatment)\b/i;

/** A short line that names a section: "MEDICATIONS", "Follow-up:", "Discharge diagnosis" */
const isHeading = (line: string) => line.length <= 60 && !/[.;,]$/.test(line) && (
  /:$/.test(line) || SECTIONS.test(line) || /^(#+ |\d+\.\s+[A-Z][a-z])/.test(line)
  || (/^[A-Z][A-Z &/-]{3,}$/.test(line))   // ALL CAPS words, no digits (so "MRN SAMPLE-2048" is not one)
);

export function chunkPages(pages: Page[], target = TARGET): Chunk[] {
  const chunks: Chunk[] = [];
  let heading = '';
  for (const { page, text } of pages) {
    let body: string[] = [];
    let label = heading;        // the heading of the section this chunk starts in
    const size = () => body.join('\n').length;
    const flush = () => {
      const words = body.join('\n').trim();
      if (words) chunks.push({ page, text: (label && !words.startsWith(label) ? `${label}\n${words}` : words).slice(0, MAX) });
      const last = body.at(-1) ?? '';
      body = [];
      label = heading;
      return last.length <= 200 ? last : '';
    };
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (isHeading(line)) {
        heading = line.replace(/:$/, '');
        if (size() >= MIN) { flush(); label = heading; continue; }
        if (!body.length) { label = heading; continue; }
        body.push(line);          // a short section: its heading stays in the text, inside the next one
        continue;
      }
      // A very long line (a PDF that lost its line breaks) is cut at sentence ends.
      for (const piece of line.length > target ? line.match(new RegExp(`.{1,${target}}(?:[.!?](?=\\s)|$)`, 'g')) ?? [line] : [line]) {
        if (size() + piece.length > target && size() >= MIN) { const carry = flush(); if (carry) body.push(carry); }
        body.push(piece.trim());
      }
    }
    flush();
  }
  return chunks;
}

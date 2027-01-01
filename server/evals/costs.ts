// What each Usra task costs in Claude tokens, from answers Claude already gave. Spends nothing.
//   npm run costs             measured from evals/cache and evals/results
//   npm run costs -- --count  also counts today's chat prompt with Anthropic's free token-counting endpoint
// The scenarios at the end are estimates: change FAMILY_MONTH to try other habits.
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { callCost } from '../src/tracing.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const json = (...p: string[]) => JSON.parse(readFileSync(path.join(here, ...p), 'utf8'));
const MODEL = 'claude-opus-5-5';
const DOCS_RUN = 'documents · reader-2026-12-28b-7ff95e38';   // the reader as it is now
const FAMILY_MONTH = { documents: 8, conversations: 12, questionsEach: 3 };

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
type Saved = { model: string; usage: Usage; parsed_output: any };
const saved: Saved[] = readdirSync(path.join(here, 'cache')).filter((f) => f.endsWith('.json')).map((f) => json('cache', f));

const usage = (fresh: number, read: number, write: number, output: number): Usage =>
  ({ input_tokens: fresh, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output });
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const usd = (n: number) => `$${n.toFixed(n < 0.1 ? 4 : 2)}`;

// ---------- Reading a document: the 15 test documents, as the current reader read them ----------
const readings = (json('results', `${DOCS_RUN}.json`).rows as { id: string; seconds: number; output: any }[]).map((row) => {
  const hit = saved.find((s) => s.model === MODEL && isDeepStrictEqual(s.parsed_output, row.output.reading ?? row.output));
  if (!hit) throw new Error(`no saved answer for ${row.id}`);
  const u = hit.usage;
  const rules = (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  // Priced as a lone document (rules written to the cache) and as one of several within 5 minutes (rules read back).
  return {
    id: row.id, seconds: row.seconds, rules, document: u.input_tokens, output: u.output_tokens,
    alone: callCost(MODEL, usage(u.input_tokens, 0, rules, u.output_tokens))!, next: callCost(MODEL, usage(u.input_tokens, rules, 0, u.output_tokens))!,
  };
});
console.log(`\nReading a document (${readings.length} test documents, Opus 5.5, effort medium)`);
console.table(Object.fromEntries(readings.map((r) => [r.id, { 'rules tokens': r.rules, 'document tokens': r.document, 'answer tokens': r.output, 'cost alone': usd(r.alone), 'cost in a batch': usd(r.next), seconds: r.seconds }])));
const doc = { alone: mean(readings.map((r) => r.alone)), next: mean(readings.map((r) => r.next)) };
console.log(`average ${usd(doc.alone)} alone, ${usd(doc.next)} in a batch · range ${usd(Math.min(...readings.map((r) => r.alone)))} to ${usd(Math.max(...readings.map((r) => r.alone)))}`);

// ---------- Asking a question ----------
const chats = saved.filter((s) => s.model === MODEL && s.parsed_output && 'refer_to' in s.parsed_output);
const answer = mean(chats.map((s) => s.usage.output_tokens));
let prompt = mean(chats.map((s) => (s.usage.cache_read_input_tokens ?? 0) + (s.usage.cache_creation_input_tokens ?? 0)));
let extra = mean(chats.map((s) => s.usage.input_tokens));
let basis = `${chats.length} saved answers, the small eval family, no document passages`;
if (process.argv.includes('--count')) {
  const { chatPromptTokens } = await import('./count.ts');
  ({ prompt, extra } = await chatPromptTokens());
  basis = 'today’s demo family, counted by Anthropic; answer length from saved answers';
}
const first = callCost(MODEL, usage(extra, 0, prompt, answer))!;
const followUp = callCost(MODEL, usage(extra, prompt, 0, answer))!;
console.log(`\nAsking a question (Opus 5.5, effort low; ${basis})`);
console.table({
  'first question': { 'cached tokens': Math.round(prompt), 'new tokens': Math.round(extra), 'answer tokens': Math.round(answer), cost: usd(first) },
  'another within 5 minutes': { 'cached tokens': Math.round(prompt), 'new tokens': Math.round(extra), 'answer tokens': Math.round(answer), cost: usd(followUp) },
});

// ---------- A family's month ----------
const { documents, conversations, questionsEach } = FAMILY_MONTH;
const month = documents * doc.alone + conversations * (first + (questionsEach - 1) * followUp);
console.log(`\nA family's month, estimated: ${documents} documents and ${conversations} conversations of ${questionsEach} questions = ${usd(month)}`);
console.log('Booking, approvals, reminders, the calendar, emergencies (999) and document search use no Claude calls: $0.\n');

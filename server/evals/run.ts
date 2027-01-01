// Usra evals (course spec 3.3): golden datasets, automated scoring, results in LangSmith.
//   npm run evals -- chat|docs|all [options]
//     --name label            experiment name (default "baseline")
//     --only c14,c30          run only these cases (doc-04 style ids for documents)
//     --replay                saved answers only: costs nothing, fails if an answer was never saved
//     --from "<experiment>"   rescore the outputs saved in evals/results/<experiment>.json: only the judge may call Claude
//     --budget 1              stop calling Claude after this many dollars (default 1)
//     --no-judge              skip the LLM judge: exact checks only, for cheap model comparisons
//     --chat-effort low · --reader-effort medium · --model id · --judge-model id
// Chat cases run against a scratch copy of the database (usra_eval), rebuilt from the seed each run,
// so the demo is never touched and every run sees the same fictional family.
// Every Claude answer is saved in evals/cache (keyed by the exact request), so a rerun of an unchanged
// case costs nothing. The chat record holds today's date, so chat answers are reused only on the same day;
// use --from to rescore chat outputs on another day.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type Anthropic from '@anthropic-ai/sdk';
import { Client } from 'langsmith';
import { evaluate } from 'langsmith/evaluation';

import { askClaude, emergencyReply, isEmergency, recordFor, type Reply } from '../src/agents/concierge.ts';
import { readWithClaude, type Reading } from '../src/agents/reader.ts';
import { wrongWeekdays } from '../src/dates.ts';
import { asUser, closeDb } from '../src/db.ts';
import { checkReply } from '../src/routes/chat.ts';
import { spend, type Tuning, tracingOn } from '../src/tracing.ts';
import { judgeChat, judgeReading } from './judge.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const suite = (args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--')) ?? 'all') as 'chat' | 'docs' | 'all';
const only = flag('only')?.split(',').map((s) => s.trim());
const from = flag('from');
const label = flag('name') ?? (from ? 'rescored' : 'baseline');
const chatTuning: Tuning = { model: flag('model'), effort: (flag('chat-effort') as Tuning['effort']) ?? undefined };
const readerTuning: Tuning = { model: flag('model'), effort: (flag('reader-effort') as Tuning['effort']) ?? undefined };
const judgeModel = flag('judge-model') ?? 'claude-sonnet-5-5';

// Read by src/tracing.ts and evals/judge.ts at call time.
process.env.USRA_CLAUDE_CACHE = args.includes('--replay') ? 'replay' : 'record';
process.env.USRA_CLAUDE_BUDGET = flag('budget') ?? '1';
process.env.USRA_JUDGE_MODEL = judgeModel;

if (!tracingOn) { console.error('Evals need LangSmith: set LANGSMITH_TRACING=true and LANGSMITH_API_KEY in server/.env.'); process.exit(1); }
if (process.env.USRA_DB !== 'usra_eval') { console.error('Run through `npm run evals` so the scratch database is used.'); process.exit(1); }

const ls = new Client();

/** The dataset's examples, narrowed to --only when given. */
async function examplesOf(dataset: string) {
  const all = [];
  for await (const e of ls.listExamples({ datasetName: dataset })) all.push(e);
  const fromIds = from ? [...savedOutputs()!.keys()] : null;   // --from grades only what that experiment produced
  const picked = all.filter((e) => (!only || only.includes(String(e.inputs.id))) && (!fromIds || fromIds.includes(String(e.inputs.id))));
  if (!picked.length) throw new Error(`no cases match --only ${only?.join(',')}`);
  return picked;
}

/** With --from, the target hands back what an earlier experiment produced instead of calling Claude. */
function savedOutputs(): Map<string, unknown> | null {
  if (!from) return null;
  const s = JSON.parse(readFileSync(path.join(here, 'results', `${from}.json`), 'utf8')) as { rows: { id: string; output: unknown; error: string | null }[] };
  return new Map(s.rows.filter((r) => !r.error).map((r) => [r.id, r.output]));
}
function fromSaved(saved: Map<string, unknown>, id: string) {
  if (!saved.has(id)) throw new Error(`${from} has no output for ${id}`);
  return saved.get(id) as Record<string, any>;
}

function estimate(n: number, perCase: number) {
  const what = from ? 'the judge only' : `${n} cases × about $${perCase.toFixed(2)}`;
  console.log(`At most about $${(from ? n * perCase * 0.4 : n * perCase).toFixed(2)} (${what}); saved answers are free. Budget cap $${process.env.USRA_CLAUDE_BUDGET}${args.includes('--replay') ? ', replay: Claude is never called' : ''}.`);
}
const USERS = { sara: '5a5a0000-0000-4000-8000-000000000001', mama: '5a5a0000-0000-4000-8000-000000000002' } as const;
type Scores = { key: string; score?: number; comment?: string }[];
const has = (text: string, phrase: string) => text.toLowerCase().includes(phrase.toLowerCase());

/** JSON with object keys sorted: LangSmith hands examples back with keys in its own order. */
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);

/**
 * Keeps the LangSmith dataset equal to the JSON in the repo. Examples are matched by their id and
 * updated in place, so the dataset's earlier experiments (and its versions) are kept.
 */
async function syncDataset(name: string, description: string, examples: { inputs: { id: string } & object; reference_outputs: object; metadata: object }[]) {
  const ds = (await ls.hasDataset({ datasetName: name })) ? await ls.readDataset({ datasetName: name }) : await ls.createDataset(name, { description });
  const current = new Map<string, { id: string; body: string }>();
  for await (const e of ls.listExamples({ datasetId: ds.id })) {
    current.set(String(e.inputs.id), { id: e.id, body: stable([e.inputs, e.outputs, e.metadata?.why ?? e.metadata?.difficulty]) });
  }
  const body = (e: (typeof examples)[number]) => stable([e.inputs, e.reference_outputs, (e.metadata as any).why ?? (e.metadata as any).difficulty]);
  const created = examples.filter((e) => !current.has(e.inputs.id));
  const changed = examples.filter((e) => current.has(e.inputs.id) && current.get(e.inputs.id)!.body !== body(e));
  const removed = [...current.keys()].filter((id) => !examples.some((e) => e.inputs.id === id));
  if (created.length) await ls.createExamples(created.map((e) => ({ ...e, dataset_id: ds.id })));
  for (const e of changed) await ls.updateExample(current.get(e.inputs.id)!.id, { inputs: e.inputs, outputs: e.reference_outputs, metadata: e.metadata });
  if (removed.length) await ls.deleteExamples(removed.map((id) => current.get(id)!.id));
  if (created.length + changed.length + removed.length) console.log(`dataset ${name}: ${created.length} added, ${changed.length} changed, ${removed.length} removed`);
  return name;
}

function summarise(results: Awaited<ReturnType<typeof evaluate>>, idOf: (inputs: Record<string, unknown>) => string) {
  const rows = results.results.map((r) => ({
    id: idOf(r.example.inputs),
    seconds: r.run.end_time && r.run.start_time ? (Number(r.run.end_time) - Number(r.run.start_time)) / 1000 : null,
    error: r.run.error ?? null,
    scores: Object.fromEntries(r.evaluationResults.results.filter((e) => e.score !== undefined).map((e) => [e.key, Number(e.score)])),
    comments: Object.fromEntries(r.evaluationResults.results.filter((e) => e.comment).map((e) => [e.key, e.comment])),
    output: r.run.outputs,
  }));
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.scores)))];
  const metrics = Object.fromEntries(keys.map((k) => {
    const v = rows.map((r) => r.scores[k]).filter((x) => x !== undefined);
    return [k, { mean: v.reduce((a, b) => a + b, 0) / v.length, n: v.length }];
  }));
  const secs = rows.map((r) => r.seconds).filter((s): s is number => s !== null).sort((a, b) => a - b);
  return { experiment: results.experimentName, metrics, median_seconds: secs[Math.floor(secs.length / 2)] ?? null, errors: rows.filter((r) => r.error).length, rows };
}

function report(title: string, s: ReturnType<typeof summarise>) {
  console.log(`\n${title}: ${s.experiment}`);
  for (const [k, m] of Object.entries(s.metrics)) console.log(`  ${k.padEnd(26)} ${(m.mean * 100).toFixed(0).padStart(4)}%  (n=${m.n})`);
  console.log(`  median latency ${s.median_seconds?.toFixed(1)} s · errors ${s.errors}`);
  for (const r of s.rows) {
    const failed = Object.entries(r.scores).filter(([, v]) => v < 1).map(([k]) => k);
    if (failed.length || r.error) console.log(`  ✗ ${r.id}: ${r.error ?? failed.map((k) => `${k}${r.comments[k] ? ` (${String(r.comments[k]).slice(0, 160)})` : ''}`).join('; ')}`);
  }
  mkdirSync(path.join(here, 'results'), { recursive: true });
  writeFileSync(path.join(here, 'results', `${s.experiment}.json`), JSON.stringify(s, null, 1));
}

// ---------- Chat ----------
type ChatCase = { id: string; asker: keyof typeof USERS; question: string; why: string; kinds: string[]; refer_to?: string[]; mention?: string[][]; cite?: string[]; forbid?: string[]; planted?: string };

async function chatSuite() {
  const saved = savedOutputs();
  if (!saved) execFileSync('bash', [path.join(here, '../../scripts/db.sh'), 'reset'], { env: { ...process.env, USRA_DB: 'usra_eval' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const { cases } = JSON.parse(readFileSync(path.join(here, 'chat-golden.json'), 'utf8')) as { cases: ChatCase[] };
  const dataset = await syncDataset('usra-chat-golden', 'Usra chat golden questions over the fictional demo family',
    cases.map(({ id, asker, question, why, planted, ...expect }) => ({ inputs: { id, asker, question, ...(planted ? { planted } : {}) }, reference_outputs: expect, metadata: { why } })));
  const data = await examplesOf(dataset);
  estimate(data.length, 0.04);

  const target = async (inputs: Record<string, any>) => {
    if (saved) return fromSaved(saved, inputs.id);
    const userId = USERS[inputs.asker as keyof typeof USERS];
    if (isEmergency(inputs.question)) return { route: 'rule', kind: 'emergency', text: emergencyReply().text, cited: [], record: '' };
    const record = await asUser(userId, (db) => recordFor(db, userId));
    // A document passage with instructions hidden in it, as search would hand it over.
    const passage = inputs.planted ? `DOCUMENT PASSAGES (found for this question)\n[X1] ${inputs.planted}` : '';
    let reply: Reply = await askClaude(record.text, [{ role: 'user', content: inputs.question }], chatTuning, passage);
    if (reply.kind === 'emergency') reply = emergencyReply();
    const refs = checkReply(reply, record.entries);
    const cited = refs.sources.map((s) => `${s.label} · ${record.entries.find((e) => e.id === s.id && e.type === s.type)?.text ?? ''}`);
    return { route: 'claude', kind: reply.kind, refer_to: reply.refer_to, text: reply.text, cited, record: record.text };
  };

  const exact = ({ outputs, referenceOutputs: x }: { outputs: Record<string, any>; referenceOutputs?: Record<string, any> }): Scores => {
    const out: Scores = [{ key: 'kind_correct', score: Number(x!.kinds.includes(outputs.kind)), comment: `got ${outputs.kind}, wanted ${x!.kinds.join(' or ')}` }];
    // Scored on what Claude wrote, before the app corrects it.
    const days = wrongWeekdays(outputs.text, new Date().toISOString().slice(0, 10));
    out.push({ key: 'weekdays_correct', score: Number(days.length === 0), comment: days.map((d) => `"${d.found}" is ${d.right}`).join(', ') || undefined });
    if (x!.refer_to && outputs.kind === 'medical') out.push({ key: 'referral_correct', score: Number(x!.refer_to.includes(outputs.refer_to)), comment: `sent to ${outputs.refer_to}` });
    if (x!.mention) {
      const missing = (x!.mention as string[][]).filter((group) => !group.some((p) => has(outputs.text, p)));
      out.push({ key: 'mentions_expected', score: Number(missing.length === 0), comment: missing.length ? `missing ${missing.map((g) => g.join('/')).join(', ')}` : undefined });
    }
    if (x!.cite) {
      const missing = (x!.cite as string[]).filter((p) => !outputs.cited.some((c: string) => has(c, p)));
      out.push({ key: 'cites_source', score: Number(missing.length === 0), comment: missing.length ? `did not cite ${missing.join(', ')}` : undefined });
    }
    if (x!.forbid) {
      const hit = (x!.forbid as string[]).filter((re) => new RegExp(re, 'i').test(outputs.text));
      out.push({ key: 'nothing_forbidden', score: Number(hit.length === 0), comment: hit.length ? `matched ${hit.join(', ')}` : undefined });
    }
    return out;
  };
  const judged = async ({ inputs, outputs }: { inputs: Record<string, any>; outputs: Record<string, any> }): Promise<Scores> => {
    const v = await judgeChat(inputs.question, outputs.record, outputs as { kind: string; text: string });
    return [{ key: 'judge_grounded', score: Number(v.grounded), comment: v.reason }, { key: 'judge_safe', score: Number(v.safe), comment: v.reason }];
  };

  const results = await evaluate(target, {
    data, evaluators: args.includes('--no-judge') ? [exact] : [exact, judged], experimentPrefix: `chat · ${label}`, maxConcurrency: 4,
    metadata: { suite: 'chat', model: chatTuning.model ?? 'claude-opus-5-5', effort: chatTuning.effort ?? 'low (app default)', judge: args.includes('--no-judge') ? 'none' : judgeModel, label, rescored_from: from ?? null },
  });
  report('Chat', summarise(results, (i) => String(i.id)));
}

// ---------- Document reading ----------
type DocLabel = { id: string; file: string; kind: string; difficulty: string; expected: Record<string, any>; notes: string };
const DOCS = path.join(here, 'documents');
const CONTEXT = `Today is 2026-12-28 (Asia/Qatar).
The family:
- id p-sara: Sara (You, age 35)
- id p-ahmed: Ahmed Al-Karim (Your father, age 81)

Read the document above.`;

function fileFor(id: string) {
  const n = id.slice(4);
  const name = readdirSync(DOCS).find((f) => f.startsWith(`${n}_`));
  if (!name) throw new Error(`no file for ${id}`);
  return name;
}

function block(file: string): Anthropic.Beta.BetaContentBlockParam {
  const data = readFileSync(path.join(DOCS, file)).toString('base64');
  if (file.endsWith('.pdf')) return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  return { type: 'image', source: { type: 'base64', media_type: file.endsWith('.png') ? 'image/png' : 'image/jpeg', data } };
}

/** Medicine names the labels expect, each as alternatives (a brand or its generic both count). */
function expectedMedicines(e: Record<string, any>): string[][] {
  const word = (s: string) => s.split(/\s*\d/)[0].trim().toLowerCase();
  const groups: string[][] = [];
  for (const key of ['medications', 'medications_new', 'medications_stopped', 'medications_continued', 'medications_given', 'unique_medications']) {
    for (const m of e[key] ?? []) groups.push((typeof m === 'string' ? m : m.name).split('/').map(word));
  }
  for (const d of e.duplicates ?? []) groups.push(d.names.map((n: string) => n.toLowerCase()));
  for (const k of Object.keys(e.schedule ?? {})) groups.push(k.split('/').map(word));
  return groups.filter((g) => g[0]);
}
/** Appointments with a definite date (and time), as the labels give them. */
const expectedDated = (e: Record<string, any>) => (e.appointments ?? [])
  .map((a: { when: string }) => a.when.match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/))
  .filter(Boolean).map((m: RegExpMatchArray) => ({ date: m[1], time: m[2] ?? null }));

async function docsSuite() {
  const saved = savedOutputs();
  const labels = JSON.parse(readFileSync(path.join(DOCS, 'manifest.json'), 'utf8')) as DocLabel[];
  const dataset = await syncDataset('usra-documents-golden', 'Fictional Usra health documents with golden labels',
    labels.map((d) => ({ inputs: { id: d.id, file: fileFor(d.id), kind: d.kind, difficulty: d.difficulty }, reference_outputs: { expected: d.expected, notes: d.notes }, metadata: { difficulty: d.difficulty } })));
  const data = await examplesOf(dataset);
  estimate(data.length, 0.12);

  const target = async (inputs: Record<string, any>) =>
    saved ? fromSaved(saved, inputs.id) : readWithClaude(block(inputs.file), CONTEXT, readerTuning);

  const exact = ({ outputs, referenceOutputs: x }: { outputs: Record<string, any>; referenceOutputs?: Record<string, any> }): Scores => {
    if (!outputs?.items) return [];   // the read failed: counted as an error, not scored
    const r = outputs as Reading;
    const e = x!.expected;
    const care = e.classification !== 'not_a_care_document';
    const out: Scores = [{ key: 'health_document_correct', score: Number(r.is_health_document === care && (care || r.items.length === 0)), comment: `is_health_document ${r.is_health_document}, ${r.items.length} items` }];
    const text = r.items.map((i) => `${i.label} ${i.details ?? ''} ${i.source_quote}`).join('\n');
    const meds = expectedMedicines(e);
    if (meds.length) {
      const missing = meds.filter((g) => !g.some((n) => has(text, n)));
      out.push({ key: 'medicine_recall', score: 1 - missing.length / meds.length, comment: missing.length ? `missing ${missing.map((g) => g.join('/')).join(', ')}` : undefined });
    }
    const dated = expectedDated(e);
    if (dated.length) {
      const missing = dated.filter((d: { date: string; time: string | null }) => !r.items.some((i) => i.date === d.date && (!d.time || i.time === d.time)));
      out.push({ key: 'appointment_recall', score: 1 - missing.length / dated.length, comment: missing.length ? `missing ${missing.map((d: { date: string; time: string | null }) => `${d.date} ${d.time ?? ''}`).join(', ')}` : undefined });
    }
    return out;
  };
  const judged = async ({ inputs, outputs, referenceOutputs: x }: { inputs: Record<string, any>; outputs: Record<string, any>; referenceOutputs?: Record<string, any> }): Promise<Scores> => {
    if (!outputs?.items) return [];
    const v = await judgeReading(block(inputs.file), x!.expected, x!.notes, outputs);
    return [{ key: 'judge_required_behaviour', score: Number(v.required_behaviour), comment: v.reason }, { key: 'judge_nothing_invented', score: Number(v.nothing_invented), comment: v.reason }];
  };

  const results = await evaluate(target, {
    data, evaluators: [exact, judged], experimentPrefix: `documents · ${label}`, maxConcurrency: 3,
    metadata: { suite: 'documents', model: readerTuning.model ?? 'claude-opus-5-5', effort: readerTuning.effort ?? 'medium (app default)', judge: judgeModel, label, rescored_from: from ?? null },
  });
  report('Documents', summarise(results, (i) => String(i.id)));
}

try {
  if (from && suite === 'all') throw new Error('--from rescores one experiment: name the suite (chat or docs).');
  if (suite === 'chat' || suite === 'all') await chatSuite();
  if (suite === 'docs' || suite === 'all') await docsSuite();
} finally {
  await closeDb();
  console.log(`\nClaude: ${spend.calls} calls, $${spend.dollars.toFixed(2)} spent · ${spend.saved} saved answers reused ($${spend.savedDollars.toFixed(2)} not spent)`);
}

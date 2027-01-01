// LangSmith tracing for every Claude call (course spec 3.3).
// On only when server/.env has LANGSMITH_TRACING=true and LANGSMITH_API_KEY; otherwise
// `traceable` runs the functions unchanged and nothing leaves the Mac.
// What is sent: the prompt text and Claude's structured answer. Never sent: images and PDFs
// (replaced by a placeholder), sign-in tokens, names in metadata (ids only).
// The demo family is fictional. Before real families, traces must be redacted or self-hosted.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { traceable } from 'langsmith/traceable';

export const tracingOn = process.env.LANGSMITH_TRACING === 'true' && !!process.env.LANGSMITH_API_KEY;
if (process.env.LANGSMITH_TRACING === 'true' && !process.env.LANGSMITH_API_KEY) {
  process.env.LANGSMITH_TRACING = 'false'; // no key: don't let the SDK try and log errors
}

/** US dollars per million tokens. LangSmith may not know a new model's price, so we send the cost ourselves. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

type Usage = {
  input_tokens: number; output_tokens: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
};
type ClaudeResponse = { model: string; stop_reason: string | null; usage: Usage; parsed_output?: unknown };
type Block = { type: string; text?: string; cache_control?: unknown };
type Params = {
  model: string; max_tokens: number; output_config?: { effort?: string };
  system?: string | Block[]; messages: { role: string; content: string | Block[] }[];
};

const slim = (content: string | Block[]) =>
  typeof content === 'string' ? content
    : content.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: b.type, note: 'file not sent to tracing' }));

/** Token counts and cost in the shape LangSmith reads (usage_metadata). */
export function usageMetadata(model: string, u: Usage) {
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const input = u.input_tokens + cacheRead + cacheWrite;   // Anthropic counts cached tokens separately
  const meta: Record<string, unknown> = {
    input_tokens: input, output_tokens: u.output_tokens, total_tokens: input + u.output_tokens,
    input_token_details: { cache_read: cacheRead, cache_creation: cacheWrite },
  };
  const p = PRICES[model];
  if (p) {
    const inputCost = (u.input_tokens * p.input + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) / 1e6;
    const outputCost = (u.output_tokens * p.output) / 1e6;
    Object.assign(meta, { input_cost: inputCost, output_cost: outputCost, total_cost: inputCost + outputCost });
  }
  return meta;
}

/** US dollars for one call, or null for a model with no price listed. */
export const callCost = (model: string, u: Usage) => (usageMetadata(model, u).total_cost as number | undefined) ?? null;

// ---------- Spending less: saved answers, fake mode and a budget ----------
// USRA_CLAUDE_CACHE=record  keep every answer in server/evals/cache and reuse it for the same request
// USRA_CLAUDE_CACHE=replay  saved answers only; a request with none fails instead of calling Claude
// USRA_FAKE_CLAUDE=1        never call Claude: a saved answer where there is one, else a canned one
// USRA_CLAUDE_BUDGET=1.50   stop calling Claude once this many dollars were spent by this process
// Read at call time, so the eval runner can set them from its flags.
const cacheMode = () => process.env.USRA_CLAUDE_CACHE as 'record' | 'replay' | undefined;
export const fakeClaude = process.env.USRA_FAKE_CLAUDE === '1';
const budget = () => (process.env.USRA_CLAUDE_BUDGET ? Number(process.env.USRA_CLAUDE_BUDGET) : Infinity);
const cacheDir = fileURLToPath(new URL('../evals/cache/', import.meta.url));

/** What this process spent and saved, for the eval summary. */
export const spend = { calls: 0, saved: 0, fake: 0, dollars: 0, savedDollars: 0 };

const costOf = (r: ClaudeResponse) => Number(usageMetadata(r.model, r.usage).total_cost ?? 0);

async function cached<R extends ClaudeResponse>(params: Params, call: () => Promise<R>, fake?: () => unknown, live = false): Promise<R> {
  const faking = fakeClaude && !live;
  const file = `${cacheDir}${createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 24)}.json`;
  if ((cacheMode() || faking) && existsSync(file)) {
    const r = JSON.parse(readFileSync(file, 'utf8')) as R;
    spend.saved++; spend.savedDollars += costOf(r);
    return r;
  }
  if (faking) {
    spend.fake++;
    return { model: 'fake', stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 }, parsed_output: fake?.() ?? null } as R;
  }
  if (cacheMode() === 'replay') throw new Error('No saved answer for this request, and replay never calls Claude. Run it once without --replay.');
  if (spend.dollars >= budget()) throw new Error(`The $${budget()} budget for this run is used up; Claude was not called.`);
  const r = await call();
  spend.calls++; spend.dollars += costOf(r);
  if (cacheMode() === 'record') {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, JSON.stringify({ model: r.model, stop_reason: r.stop_reason, usage: r.usage, parsed_output: r.parsed_output ?? null }));
  }
  return r;
}

/**
 * Runs one Claude call as an "llm" step in the current trace.
 * `call` makes the request; `params` is what was asked, for the trace and the saved-answer key.
 * `fake` gives a stand-in answer for fake mode; `live` calls Claude even then (src/live-chat.ts).
 */
export function traceClaude<R extends ClaudeResponse>(name: string, params: Params, call: () => Promise<R>, fake?: () => unknown, live = false): Promise<R> {
  const run = traceable(async (_request: Record<string, unknown>) => cached(params, call, fake, live), {
    name,
    run_type: 'llm',
    metadata: {
      ls_provider: 'anthropic', ls_model_name: params.model, ls_max_tokens: params.max_tokens, effort: params.output_config?.effort,
      saved_answers: cacheMode() ?? (fakeClaude && !live ? 'fake' : 'off'),
    },
    processOutputs: (r) => ({
      parsed_output: r.parsed_output ?? null,
      stop_reason: r.stop_reason,
      answered_by: r.model,   // differs from the model asked when the server-side fallback answered
      usage_metadata: usageMetadata(r.model, r.usage),
    }),
  });
  return run({
    model: params.model,
    effort: params.output_config?.effort,
    system: params.system === undefined ? undefined : slim(params.system),
    messages: params.messages.map((m) => ({ role: m.role, content: slim(m.content) })),
  });
}

/** Settings an eval or A/B experiment may change. The app always uses the defaults. */
export type Tuning = {
  model?: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Told what the call cost, or null when the model that answered has no listed price. */
  onCost?: (usd: number | null) => void;
};

/** A whole request (reading a document, answering a question) as one trace. Ids only in metadata. */
export const traceStep = traceable;

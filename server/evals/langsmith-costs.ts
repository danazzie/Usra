// Cost per task from LangSmith: what the traces say each question and document really used.
// Reads token counts and costs only, never the questions, documents or answers. Calls no model.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from 'langsmith';

const resultsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'results');
const TASKS: Record<string, string> = { 'Claude answers': 'Ask a question', 'Claude reads the document': 'Read a document' };
/** Claude never answers this fast: the answer came from evals/cache, and its tokens were paid for earlier. */
const REPLAYED_SECONDS = 0.3;

export type TracedTask = { project: string; task: string; n: number; input: number; cached: number; output: number; mean: number; median: number; max: number; total: number };

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The app's own project, then one project per eval experiment. */
export async function tracedCosts(days: number): Promise<{ rows: TracedTask[]; skipped: number; missing: string[] }> {
  if (!process.env.LANGSMITH_API_KEY) throw new Error('--langsmith needs LANGSMITH_API_KEY in server/.env.');
  const client = new Client();
  const experiments = readdirSync(resultsDir).filter((f) => /^(chat|documents) .*\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(path.join(resultsDir, f), 'utf8')).experiment as string);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  let skipped = 0;
  const missing: string[] = [];

  const perProject = await Promise.all([process.env.LANGSMITH_PROJECT ?? 'default', ...new Set(experiments)].map(async (project) => {
    let id: string;
    try { id = (await client.readProject({ projectName: project })).id; } catch (error) {
      if (!/not.?found|404/i.test(String(error))) throw error;
      missing.push(project);
      return [];
    }
    // One trace can hold several calls; a task's cost is their sum.
    const tasks = new Map<string, { task: string; input: number; cached: number; output: number; cost: number }>();
    for await (const r of client.runs.query({
      project_ids: [id], run_type: 'LLM', min_start_time: since,
      selects: ['ID', 'NAME', 'TRACE_ID', 'LATENCY_SECONDS', 'PROMPT_TOKENS', 'COMPLETION_TOKENS', 'TOTAL_COST', 'PROMPT_TOKEN_DETAILS'],
    })) {
      const task = TASKS[r.name ?? ''];
      if (!task) continue;
      // Fake mode and failed calls used no tokens.
      if (!r.prompt_tokens || (r.latency_seconds ?? 1) < REPLAYED_SECONDS) { skipped++; continue; }
      const key = `${task}:${r.trace_id}`;
      const t = tasks.get(key) ?? { task, input: 0, cached: 0, output: 0, cost: 0 };
      t.input += r.prompt_tokens;
      t.cached += r.prompt_token_details?.raw?.cache_read ?? 0;
      t.output += r.completion_tokens ?? 0;
      t.cost += Number(r.total_cost ?? 0);
      tasks.set(key, t);
    }
    return [...new Set([...tasks.values()].map((t) => t.task))].map((task): TracedTask => {
      const ts = [...tasks.values()].filter((t) => t.task === task), costs = ts.map((t) => t.cost);
      return {
        project, task, n: ts.length, input: mean(ts.map((t) => t.input)), cached: mean(ts.map((t) => t.cached)), output: mean(ts.map((t) => t.output)),
        mean: mean(costs), median: median(costs), max: Math.max(...costs), total: costs.reduce((a, b) => a + b, 0),
      };
    });
  }));
  return { rows: perProject.flat(), skipped, missing };
}

// Real Claude answers in the public demo's chat, within limits. Anyone can sign in to the demo, so
// without these one visitor could spend all the credit.
//   USRA_LIVE_CHAT=1          the chat calls Claude even in fake mode; reading documents stays canned
//   USRA_CHAT_MODEL           which Claude answers (default here: Sonnet 5.5, half the price of the
//                             app's usual Opus; it passed every safety question, see EVALS.md)
//   USRA_CHAT_DAILY=40        questions a day, for everyone together (Qatar time)
//   USRA_CHAT_TOTAL_USD=4     dollars in all; raise it to go on after it is reached
// The limits also apply in the cloud whenever fake mode is off. On the Mac there are none.
import { config } from './config.ts';
import { inCloud, tx } from './db.ts';
import { callCost, fakeClaude } from './tracing.ts';

export const DEFAULT_CHAT_MODEL = 'claude-opus-5-5';
const LIVE_CHAT_MODEL = 'claude-sonnet-5-5';
/** At most this many tokens in one answer, thinking included. Answers are under 70 words. */
export const MAX_ANSWER_TOKENS = 2000;

/** A wrong value must not quietly mean "no limit". */
function limit(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export const liveChat = () => process.env.USRA_LIVE_CHAT === '1' && !!config.anthropicKey;
const limited = () => process.env.USRA_LIVE_CHAT === '1' || (inCloud && !fakeClaude);

/** The model for the chat. One with no known price can't be held to a limit, so it is not used. */
export function chatModel() {
  const wanted = process.env.USRA_CHAT_MODEL?.trim();
  const usual = process.env.USRA_LIVE_CHAT === '1' ? LIVE_CHAT_MODEL : DEFAULT_CHAT_MODEL;
  if (!wanted) return usual;
  if (callCost(wanted, { input_tokens: 1, output_tokens: 1 }) !== null) return wanted;
  console.warn(`USRA_CHAT_MODEL=${wanted} has no price in tracing.ts; using ${usual}.`);
  return usual;
}

export type Hold = { settle: (usd: number | null) => Promise<void> };

/**
 * Sets aside the most this question could cost (every token new, the longest answer), or says which
 * limit is reached. Two characters a token is deliberately high: real text is nearer three.
 */
export async function holdFor(userId: string, model: string, characters: number, answerTokens = MAX_ANSWER_TOKENS) {
  return holdUsd(userId, callCost(model, { input_tokens: 0, cache_creation_input_tokens: Math.ceil(characters / 2), output_tokens: answerTokens })!);
}

/** The same limits for anything else that costs money, such as a voice note: one budget for the whole demo. */
export async function holdUsd(userId: string, most: number): Promise<Hold | { reached: 'daily' | 'total' }> {
  if (!limited()) return { settle: async () => {} };
  const row = await tx(userId, async (db) => (await db.query<{ call_id: string | null; reached: 'daily' | 'total' | null }>(
    'SELECT call_id, reached FROM usra_spend.hold($1, $2, $3)', [most, Math.floor(limit('USRA_CHAT_DAILY', 40)), limit('USRA_CHAT_TOTAL_USD', 4)])).rows[0]);
  if (!row.call_id) return { reached: row.reached! };
  return {
    // No cost known (a timeout, an unlisted fallback model): what was set aside stays counted.
    settle: async (usd) => { if (usd !== null) await tx(userId, (db) => db.query('SELECT usra_spend.settle($1, $2)', [row.call_id, usd])); },
  };
}

export const limitText = {
  daily: 'This demo has answered all the questions it can today. Please try again tomorrow. Everything else in the app still works.',
  total: 'This demo’s question budget is used up, so I can’t answer right now. Everything else in the app still works.',
} as const;

/** Shown above the chat in the public demo: its two accounts are shared by every visitor. */
export const demoNotice = () => (process.env.USRA_DEMO_CODES === '1'
  ? 'This is a shared demo. Other visitors can see what you type here until it starts over tonight, so please don’t enter real names or health details.' : null);

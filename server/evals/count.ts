// Counts the chat prompt for the demo family as it is now. Token counting is free: Claude writes nothing.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { passagesFor, recordFor, Reply, SYSTEM } from '../src/agents/concierge.ts';
import { config } from '../src/config.ts';
import { asUser, closeDb } from '../src/db.ts';

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const QUESTION = 'What should Omar bring to his eye check?';

export async function chatPromptTokens() {
  const { record, passages } = await asUser(SARA, async (db) => {
    const record = await recordFor(db, SARA);
    return { record: record.text, passages: (await passagesFor(db, QUESTION, record.people)).text };
  });
  await closeDb();
  const client = new Anthropic({ apiKey: config.anthropicKey });
  const count = async (system: string[]) => (await client.beta.messages.countTokens({
    model: 'claude-opus-5-5', output_config: { effort: 'low', format: betaZodOutputFormat(Reply) }, system: system.map((text) => ({ type: 'text' as const, text })), messages: [{ role: 'user', content: QUESTION }],
  })).input_tokens;
  const withRecord = await count([SYSTEM, record]);
  const all = passages ? await count([SYSTEM, record, passages]) : withRecord;
  const question = 20;   // the question itself, a handful of tokens either way
  return { prompt: withRecord - question, extra: all - withRecord + question };
}

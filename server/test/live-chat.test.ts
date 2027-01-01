// The public demo's chat limits (src/live-chat.ts). Claude is replaced by a fixed reply: no key, no cost.
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';

import pg from 'pg';

import type { Reply } from '../src/agents/concierge.ts';
import { config } from '../src/config.ts';
import { closeDb } from '../src/db.ts';
import { chatModel, demoNotice, holdFor, limitText } from '../src/live-chat.ts';
import { sendMessage } from '../src/routes/chat.ts';

const SARA = '5a5a0000-0000-4000-8000-000000000001';
const admin = new pg.Pool({ ...config.pg, user: 'postgres', max: 1 });
const names = ['USRA_LIVE_CHAT', 'USRA_CHAT_DAILY', 'USRA_CHAT_TOTAL_USD', 'USRA_CHAT_MODEL', 'USRA_DEMO_CODES'];
const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
const started = new Date();
let firstId = 0;      // rows from before this test stay
let base = { today: 0, spent: 0 };

const calls = async () => (await admin.query(`SELECT id::int, held_usd::float AS held, cost_usd::float AS cost FROM usra_spend.chat_calls WHERE id > $1 ORDER BY id`, [firstId])).rows;
const clear = () => admin.query(`DELETE FROM usra_spend.chat_calls WHERE id > $1`, [firstId]);
/** Limits on top of whatever this database had already counted. */
function limits(daily: number, usd: number) {
  process.env.USRA_LIVE_CHAT = '1';
  process.env.USRA_CHAT_DAILY = String(base.today + daily);
  process.env.USRA_CHAT_TOTAL_USD = String(base.spent + usd);
}
const answer = (cost: number | null = 0.01) => {
  let asked = 0;
  const ask = async (_r: string, _h: unknown, tuning: { onCost?: (usd: number | null) => void } = {}): Promise<Reply> => {
    asked++; tuning.onCost?.(cost);
    return { kind: 'answer', refer_to: null, text: 'ok', sources: [], open: null };
  };
  return { ask, count: () => asked };
};

before(async () => {
  const r = (await admin.query(`SELECT coalesce(max(id), 0)::int AS id, count(*) FILTER (WHERE day = (now() AT TIME ZONE 'Asia/Qatar')::date)::int AS today,
    coalesce(sum(coalesce(cost_usd, held_usd)), 0)::float AS spent FROM usra_spend.chat_calls`)).rows[0];
  firstId = r.id; base = { today: r.today, spent: r.spent };
});
afterEach(async () => {
  await clear();
  for (const n of names) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; }
});
after(async () => {
  await admin.query(`DELETE FROM usra.chat_threads WHERE created_at >= $1 AND user_id = $2`, [started, SARA]);
  await admin.end();
  await closeDb();
});

test('after the day’s questions, Claude is not asked and the chat says so', async () => {
  limits(2, 100);
  const a = answer();
  for (let i = 0; i < 2; i++) assert.equal((await sendMessage(SARA, 'When is the dentist?', i === 0, a.ask)).message.text, 'ok');
  const third = (await sendMessage(SARA, 'And the eye clinic?', false, a.ask)).message;
  assert.equal(third.text, limitText.daily);
  assert.equal(third.kind, 'cannot_do');
  assert.equal(a.count(), 2);
  assert.deepEqual((await calls()).map((c) => c.cost), [0.01, 0.01], 'the real cost replaces what was set aside');
});

test('the dollar limit stops a question that could go over it', async () => {
  limits(100, 0.0001);
  const a = answer();
  assert.equal((await sendMessage(SARA, 'When is the dentist?', true, a.ask)).message.text, limitText.total);
  assert.equal(a.count(), 0);
  assert.equal((await calls()).length, 0);
});

test('an emergency is answered even when the limits are used up', async () => {
  limits(0, 0);
  assert.match((await sendMessage(SARA, 'Mama has chest pain', true, answer().ask)).message.text, /999/);
});

test('questions sent at the same moment cannot pass the limit together', async () => {
  limits(3, 100);
  const got = await Promise.all(Array.from({ length: 8 }, () => holdFor(SARA, chatModel(), 10_000)));
  assert.equal(got.filter((h) => !('reached' in h)).length, 3);
});

test('a failed call: refused by Claude costs nothing, an unknown outcome stays counted', async () => {
  limits(10, 100);
  await assert.rejects(sendMessage(SARA, 'q', true, async () => { throw Object.assign(new Error('busy'), { status: 529 }); }));
  await assert.rejects(sendMessage(SARA, 'q', true, async () => { throw new Error('timed out'); }));
  const [refused, unknown] = await calls();
  assert.equal(refused.cost, 0);
  assert.equal(unknown.cost, null);
  assert.ok(unknown.held > 0);
});

test('a mistyped setting never means no limit, or a model with no price', async () => {
  limits(10, 100);
  process.env.USRA_CHAT_TOTAL_USD = 'four';
  assert.deepEqual(await holdFor(SARA, chatModel(), 1000), { reached: 'total' });
  process.env.USRA_CHAT_MODEL = 'claude-unknown';
  assert.equal(chatModel(), 'claude-sonnet-5-5');
  process.env.USRA_CHAT_MODEL = 'claude-haiku-5-5';
  assert.equal(chatModel(), 'claude-haiku-5-5');
});

test('without the demo settings there are no limits and no notice', async () => {
  for (const n of names) delete process.env[n];
  await (await holdFor(SARA, chatModel(), 1000) as { settle: (n: number) => Promise<void> }).settle(1);
  assert.equal((await calls()).length, 0);
  assert.equal(demoNotice(), null);
  process.env.USRA_DEMO_CODES = '1';
  assert.match(demoNotice()!, /shared demo/);
});

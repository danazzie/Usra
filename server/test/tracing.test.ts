import assert from 'node:assert/strict';
import { test } from 'node:test';

import { usageMetadata } from '../src/tracing.ts';

test('cost per Claude call, from Opus 5.5 prices', () => {
  const m = usageMetadata('claude-opus-5-5', { input_tokens: 2000, output_tokens: 500, cache_read_input_tokens: 10000, cache_creation_input_tokens: 0 });
  assert.equal(m.input_tokens, 12000);
  assert.equal(m.total_tokens, 12500);
  assert.ok(Math.abs((m.total_cost as number) - (2000 * 4 + 10000 * 0.2 + 500 * 20) / 1e6) < 1e-12);
  assert.equal(usageMetadata('some-other-model', { input_tokens: 1, output_tokens: 1 }).total_cost, undefined, 'unknown prices are left to LangSmith');
});

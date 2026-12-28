import { networkInterfaces } from 'node:os';

import { serve } from '@hono/node-server';

import { app } from './app.ts';
import { config } from './config.ts';
import { fakeClaude, tracingOn } from './tracing.ts';

// 0.0.0.0 so the phone on the same Wi-Fi can reach it.
serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, ({ port }) => {
  const lan = Object.values(networkInterfaces()).flat().find((n) => n?.family === 'IPv4' && !n.internal)?.address;
  console.log(`Usra server on http://localhost:${port}${lan ? ` and http://${lan}:${port} (phone)` : ''}`);
  console.log(tracingOn ? `Tracing Claude calls to LangSmith, project ${process.env.LANGSMITH_PROJECT ?? 'default'}.` : 'LangSmith tracing is off.');
  if (fakeClaude) console.log('Fake mode is on (USRA_FAKE_CLAUDE=1): Usra answers with canned text and never calls Claude.');
  if (!config.anthropicKey) console.log('No ANTHROPIC_API_KEY in server/.env: reading documents and Usra chat are off.');
});

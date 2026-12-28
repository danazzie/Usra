// Usra's MCP server (course spec 3.1): the family's record as tools for any MCP client, such as
// Claude Desktop, Claude Code or another agent. Runs over stdio on the family's own machine.
//
//   USRA_TOKEN=<session token> npm run mcp       (npm run mcp:token -- sara@example.com makes one locally)
//
// Why MCP and not just the HTTP API: the API is shaped for the app's screens. MCP gives an agent
// a small set of self-describing tools it can discover and call on its own, with the same rules as
// the app. The server signs in as one person, so row-level security decides what every tool can see,
// exactly as in the app, and nothing that acts in the world happens without that person's OK in the
// app (start_booking only starts the booking agent, which then waits for a choice and an approval).
//
// stdout carries the protocol: anything for people goes to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createHash } from 'node:crypto';
import { z } from 'zod/v4';

import { asUser, closeDb, tx } from '../db.ts';
import { listPeople, can, type Person } from '../people.ts';
import { searchDocuments } from '../rag/index.ts';
import { calendar, localDate } from '../routes/week.ts';
import { addDays } from '../dates.ts';

const API = process.env.USRA_URL ?? 'http://localhost:8787';
const token = process.env.USRA_TOKEN;
if (!token) { console.error('Set USRA_TOKEN to a Usra session token (npm run mcp:token -- <email>).'); process.exit(1); }
const userId = await tx(null, async (db) =>
  (await db.query<{ id: string | null }>('SELECT usra.auth_session_user($1) AS id', [createHash('sha256').update(token).digest()])).rows[0]?.id ?? null);
if (!userId) { console.error('That session token is not valid (signed out or expired).'); process.exit(1); }

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }] });
const refuse = (message: string) => ({ ...text(message), isError: true });
const people = () => asUser(userId, (db) => listPeople(db, userId));
const byName = (list: Person[], name: string) => {
  const n = name.trim().toLowerCase();
  return list.find((p) => p.name.toLowerCase() === n || p.label.toLowerCase() === n) ?? list.find((p) => p.name.toLowerCase().startsWith(n));
};

const server = new McpServer({ name: 'usra', version: '0.1.0' }, {
  instructions: 'Usra is a non-clinical family health concierge. These tools read one family\'s record as the signed-in person may see it. ' +
    'Quote documents exactly and say which document and page. Never give medical advice or interpret results or doses: send those questions to the doctor or pharmacist. ' +
    'Nothing is booked without the person\'s OK in the Usra app.',
});

server.registerTool('family', {
  title: 'Who is in the family',
  description: 'The people the signed-in person can see, with what they may do for each (open the record, ask Usra to book, approve). Call this first to get names for the other tools.',
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async () => text((await people()).map((p) => ({
  name: p.name, who: p.label, age: p.age,
  may: { open_record: p.canOpen, ask_usra_to_book: can(p, 'request_actions'), approve: can(p, 'approve_actions') },
}))));

server.registerTool('search_documents', {
  title: 'Search the family\'s documents',
  description: 'Finds the passages in the family\'s health documents (letters, prescriptions, results, photos Usra has read) that best answer a question. ' +
    'Hybrid search: meaning (multilingual embeddings) and exact words. Returns each passage with its document, page and person. Use it for "what did the letter say about…" questions.',
  inputSchema: {
    question: z.string().min(3).max(500).describe('The question, in the family\'s own words'),
    limit: z.number().int().min(1).max(10).default(4).describe('How many passages'),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ question, limit }) => {
  const list = await people();
  const found = await asUser(userId, (db) => searchDocuments(db, question, limit));
  if (!found.length) return text('No passage in the documents this person can see matches that question.');
  return text(found.map((p) => ({
    document: p.title, page: p.page, about: list.find((x) => x.id === p.personId)?.name ?? 'not yet filed to anyone',
    passage: p.text, score: p.score,
  })));
});

server.registerTool('whats_coming_up', {
  title: 'What is coming up',
  description: 'Appointments, check-ups, medicine reminders and other events in the family calendar for the next days, for everyone (or one person) the signed-in person can see.',
  inputSchema: {
    days: z.number().int().min(1).max(31).default(7).describe('How many days ahead, from today'),
    person: z.string().optional().describe('Only this person (a name from the family tool)'),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ days, person }) => {
  const list = await people();
  const who = person ? byName(list, person) : null;
  if (person && !who) return refuse(`No one called ${person} in this family. Use the family tool for names.`);
  const items = await asUser(userId, async (db) => {
    const today = localDate(new Date(), 'Asia/Qatar');
    return calendar(db, userId, today, addDays(today, days - 1));
  });
  const shown = items.filter((e) => e.status === 'scheduled' && !e.past && (!who || e.personId === who.id));
  if (!shown.length) return text(`Nothing in the calendar for the next ${days} days.`);
  return text(shown.map((e) => ({
    who: list.find((p) => p.id === e.personId)?.name, what: e.title, kind: e.kind, date: e.date, time: e.time, where: e.place,
  })));
});

server.registerTool('start_booking', {
  title: 'Ask Usra to book an appointment',
  description: 'Starts Usra\'s booking agent for one person: it compares nearby places (insurance network, travel time, free times that fit the family\'s week) and drafts the booking. ' +
    'It does NOT book: the person chooses a time and approves (press and hold) in the Usra app. Returns the options found.',
  inputSchema: {
    person: z.string().describe('Who it is for (a name from the family tool)'),
    need: z.string().min(2).max(120).describe('What to book, e.g. "Dental check-up"'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
}, async ({ person, need }) => {
  const who = byName(await people(), person);
  if (!who) return refuse(`No one called ${person} in this family. Use the family tool for names.`);
  if (!can(who, 'request_actions')) return refuse(`This person can't ask Usra to book for ${who.name}.`);
  // Through the same API route as the app, so the same checks, task and booking agent (LangGraph) apply.
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    });
    const json = await r.json().catch(() => null) as any;
    if (!r.ok) throw new Error(json?.message ?? `Usra answered ${r.status}`);
    return json;
  };
  try {
    const { id } = await call('/tasks/booking', { personId: who.id, need });
    const task = await call(`/tasks/${id}`);
    const options = (task.options?.options ?? []).map((o: any) => ({
      place: o.name, network: o.network?.text, travel_minutes: o.travelMinutes, why: o.why,
      suggested_time: o.best?.startsAt ?? null, clash: o.best?.clash ?? null, other_times: o.slots.length - (o.best ? 1 : 0),
    }));
    return text({ task: task.title, status: 'Waiting for a choice in the Usra app. Nothing is booked until it is approved there.', options });
  } catch (error) {
    return refuse(`Usra couldn't start the booking: ${(error as Error).message}. Is the Usra server running at ${API}?`);
  }
});

await server.connect(new StdioServerTransport());
console.error(`Usra MCP server ready (4 tools), signed in as user ${userId.slice(0, 8)}…`);
const stop = async () => { await closeDb(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

import { Hono } from 'hono';
import { z } from 'zod';

import { traceStep } from '../tracing.ts';
import { askClaude, ChatError, emergencyReply, isEmergency, passagesFor, recordFor, SYSTEM, type Entry, type Reply } from '../agents/concierge.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { addDays, fixWeekdays } from '../dates.ts';
import { bad } from '../errors.ts';
import { chatModel, demoNotice, holdFor, limitText } from '../live-chat.ts';
import { can, listPeople } from '../people.ts';
import { needsAttention, preventionFor } from './prevention.ts';
import { calendar, localDate } from './week.ts';

export const chatRoutes = new Hono<AuthEnv>();

/** The answer format also goes to Claude and counts as input; about this long, rounded up. */
const SCHEMA_CHARACTERS = 6000;

const pretty = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

type Source = { type: Entry['type']; id: string; personId: string | null; label: string; quote: string; documentId?: string | null };
type Refs = { kind: Reply['kind']; refer_to: Reply['refer_to']; sources: Source[]; open: Source | { type: 'week' | 'add' } | null };

const messageOut = (m: { id: string; role: string; content: string; refs: Partial<Refs>; created_at: Date }) => ({
  id: m.id, role: m.role, text: m.content, at: m.created_at,
  kind: m.refs.kind ?? null, referTo: m.refs.refer_to ?? null, sources: m.refs.sources ?? [], open: m.refs.open ?? null,
});

async function latestThread(db: Db, userId: string) {
  return (await db.query(`SELECT id FROM usra.chat_threads WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`, [userId])).rows[0]?.id as string | undefined;
}

chatRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const threadId = await latestThread(db, userId);
    if (!threadId) return { threadId: null, messages: [], notice: demoNotice() };
    const rows = (await db.query(
      `SELECT * FROM (SELECT id, role, content, refs, created_at FROM usra.chat_messages WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 40) m
       ORDER BY created_at`, [threadId])).rows;
    return { threadId, messages: rows.map(messageOut), notice: demoNotice() };
  }));
});

/** Keep only sources that exist, with words that really are in them; the model is not trusted to quote. */
export function checkReply(reply: Reply, entries: Entry[]): Refs {
  const byKey = new Map(entries.map((e) => [e.key.toUpperCase(), e]));
  const sources: Source[] = [];
  for (const s of reply.sources) {
    const e = byKey.get(s.ref.trim().toUpperCase());
    if (!e || sources.some((x) => x.id === e.id && x.type === e.type)) continue;
    // Only words from a document are shown as a quote; other entries show their label.
    const quote = (e.type === 'fact' || e.type === 'passage') && s.quote.trim() && e.text.toLowerCase().includes(s.quote.trim().toLowerCase()) ? s.quote.trim() : e.label;
    sources.push({ type: e.type, id: e.id, personId: e.personId, label: e.label, quote: quote.slice(0, 500), documentId: e.documentId ?? null });
  }
  const o = reply.open?.trim();
  const target = o && byKey.get(o.toUpperCase());
  const open = o === 'week' || o === 'add' ? { type: o } as const
    : target ? { type: target.type, id: target.id, personId: target.personId, label: target.label, quote: '', documentId: target.documentId ?? null } : null;
  return { kind: reply.kind, refer_to: reply.kind === 'medical' ? reply.refer_to ?? 'doctor' : null, sources: reply.kind === 'emergency' ? [] : sources, open: reply.kind === 'emergency' ? null : open };
}

/** US1: ask in your own words. */
const sendMessageRun = async (userId: string, text: string, fresh: boolean, ask = askClaude) => {
  // 1. Save the question (and start a thread if needed).
  const { threadId, history, householdId } = await asUser(userId, async (db) => {
    const household = (await db.query(
      `SELECT household_id FROM usra.household_members WHERE user_id = $1 ORDER BY created_at LIMIT 1`, [userId])).rows[0]?.household_id;
    let threadId = fresh ? undefined : await latestThread(db, userId);
    if (!threadId) {
      threadId = (await db.query(`INSERT INTO usra.chat_threads (household_id, user_id, title) VALUES ($1, $2, $3) RETURNING id`,
        [household, userId, text.slice(0, 200)])).rows[0].id as string;
    }
    await db.query(`INSERT INTO usra.chat_messages (household_id, thread_id, role, content) VALUES ($1, $2, 'user', $3)`, [household, threadId, text]);
    const history = (await db.query(
      `SELECT role, content FROM (SELECT role, content, created_at FROM usra.chat_messages WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 10) m ORDER BY created_at`,
      [threadId])).rows as { role: 'user' | 'assistant'; content: string }[];
    return { threadId: threadId!, history, householdId: household as string };
  });

  // 2. US4: an emergency is answered at once, without Claude.
  let reply: Reply;
  let entries: Entry[] = [];
  let model: string | null = null;
  if (isEmergency(text)) {
    reply = emergencyReply();
  } else {
    const { record, passages } = await asUser(userId, async (db) => {
      const record = await recordFor(db, userId);
      return { record, passages: await passagesFor(db, text, record.people) };   // RAG, under row-level security
    });
    entries = [...record.entries, ...passages.entries];
    // The API wants the conversation to start with the person, so drop a leading answer.
    while (history[0]?.role === 'assistant') history.shift();
    const wanted = chatModel();
    const hold = await holdFor(userId, wanted, SYSTEM.length + record.text.length + passages.text.length + JSON.stringify(history).length + SCHEMA_CHARACTERS);
    if ('reached' in hold) {
      reply = { kind: 'cannot_do', refer_to: null, text: limitText[hold.reached], sources: [], open: null };
    } else {
      let cost: number | null = null;
      try {
        reply = await ask(record.text, history, { model: wanted, onCost: (usd) => { cost = usd; } }, passages.text);
      } catch (error) {
        // Claude turned the request down (a wrong key, too busy): nothing was billed.
        if (cost === null && typeof (error as { status?: number }).status === 'number') cost = 0;
        throw error;
      } finally {
        await hold.settle(cost);
      }
      model = wanted;
    }
    if (reply.kind === 'emergency') reply = emergencyReply();
    reply = { ...reply, text: fixWeekdays(reply.text, localDate(new Date(), 'Asia/Qatar')) };
  }
  const refs = checkReply(reply, entries);

  // 3. Save the answer and its citations.
  return asUser(userId, async (db) => {
    const row = (await db.query(
      `INSERT INTO usra.chat_messages (household_id, thread_id, role, content, route, model, refs)
       VALUES ($1, $2, 'assistant', $3, $4, $5, $6) RETURNING id, role, content, refs, created_at`,
      [householdId, threadId, reply.text.slice(0, 4000), reply.kind, model, refs])).rows[0];
    let ordinal = 0;
    for (const s of refs.sources) {
      if (s.type !== 'fact' && s.type !== 'passage') continue;
      await db.query(
        `INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, ${s.type === 'fact' ? 'passport_fact_id' : 'chunk_id'}, quote)
         VALUES ($1, $2, $3, $4, $5)`,
        [householdId, row.id, ++ordinal, s.id, s.quote]);
    }
    await db.query(`UPDATE usra.chat_threads SET title = coalesce(title, $2) WHERE id = $1`, [threadId, text.slice(0, 200)]);
    return { threadId, message: messageOut(row) };
  });
};

chatRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ text: z.string().trim().min(1).max(2000), fresh: z.boolean().default(false) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Write a question first.');
  try {
    return c.json(await sendMessage(userId, parsed.data.text, parsed.data.fresh));
  } catch (error) {
    if (error instanceof ChatError) throw bad(error.message);
    const status = (error as { status?: number }).status;
    if (status === 401) throw bad('Usra can’t answer: the Claude key on the server was not accepted.');
    if (status === 429 || status === 529) throw bad('Usra is busy. Try again in a minute.');
    throw error;
  }
});

/** US6: everything Usra is keeping an eye on, from real data. */
chatRoutes.get('/handling', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const people = await listPeople(db, userId);
    const name = (id: string | null) => people.find((p) => p.id === id)?.name ?? 'Not filed yet';
    const today = localDate(new Date(), 'Asia/Qatar');
    const items: { id: string; group: 'needs_you' | 'in_progress' | 'watching'; title: string; note: string; personId: string | null; href: string }[] = [];

    const docs = (await db.query(
      `SELECT id, person_id, coalesce(title, original_filename) AS title, status, status_reason FROM usra.inbox_items
       WHERE status IN ('received', 'reading', 'needs_owner', 'needs_review') ORDER BY created_at DESC LIMIT 20`)).rows;
    for (const d of docs) {
      const reading = d.status === 'reading';
      items.push({
        id: `doc-${d.id}`, group: reading ? 'in_progress' : 'needs_you', personId: d.person_id, href: `/document/${d.id}`,
        title: reading ? `Reading “${d.title}”` : `Check “${d.title}”`,
        note: reading ? 'Looking for names, dates and places' : d.status === 'needs_owner' ? 'Say who it is for' : d.status === 'received' ? (d.status_reason ?? 'Not read yet') : `${name(d.person_id)} · nothing is saved until you file it`,
      });
    }

    // A recommendation Usra is already booking shows as a task instead.
    const booking = new Set((await db.query(
      `SELECT source_event_id FROM usra.tasks WHERE source_event_id IS NOT NULL AND status <> 'stopped'`)).rows.map((r) => r.source_event_id));
    for (const e of await calendar(db, userId, today, addDays(today, 45))) {
      if (e.status !== 'scheduled' || !/\(recommended\)$/.test(e.title) || booking.has(e.eventId)) continue;
      items.push({ id: `event-${e.eventId}`, group: 'watching', personId: e.personId, href: `/event/${e.eventId}`,
        title: `${e.title.replace(/\s*\(recommended\)$/, '')} for ${name(e.personId)}`, note: `Recommended by a document · not booked yet · due by ${pretty(e.date)}` });
    }

    const supplies = (await db.query(
      `SELECT id, person_id, name, runs_out_on, expires_on FROM usra.supplies s
       WHERE status = 'active'
         AND NOT EXISTS (SELECT 1 FROM usra.deliveries d WHERE d.supply_id = s.id AND d.delivered_at IS NULL AND d.window_end > now())
         AND (runs_out_on <= $1::date OR expires_on <= $2::date)`, [addDays(today, 10), addDays(today, 30)])).rows;
    for (const s of supplies) {
      if (!can(people.find((p) => p.id === s.person_id), 'view_passport')) continue;
      items.push({ id: `supply-${s.id}`, group: 'watching', personId: s.person_id, href: `/person/${s.person_id}`,
        title: `${s.name} for ${name(s.person_id)}`,
        note: s.runs_out_on && s.runs_out_on <= addDays(today, 10) ? `Runs out about ${pretty(s.runs_out_on)}` : `Expires ${pretty(s.expires_on)}` });
    }
    // RM3–5: vaccines and check-ups due now or soon, from published guidance.
    for (const p of people) {
      if (!p.canOpen || !can(p, 'view_passport')) continue;
      for (const i of (await preventionFor(db, p.id, today)).filter(needsAttention)) {
        items.push({ id: `prevention-${p.id}-${i.ruleId}`, group: 'watching', personId: p.id, href: `/person/${p.id}/prevention`,
          title: `${i.title} for ${name(p.id)}`,
          note: `${i.status === 'soon' && i.dueOn ? `Due ${pretty(i.dueOn)}` : i.last ? 'Due now' : `Not on ${p.relation === 'self' ? 'your' : `${name(p.id)}’s`} record`}${i.demo ? ' · demo guidance' : ''}` });
      }
    }
    return { items };
  }));
});

/** One trace per question: the record Usra built, the Claude call and the saved reply sit under it. */
export const sendMessage = traceStep(sendMessageRun, {
  name: 'Usra chat', run_type: 'chain',
  processInputs: ({ args }) => ({ user_id: args[0], question: args[1], new_thread: args[2] }),
});

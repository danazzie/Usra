// Who can see a person's record, and what has happened to it. Only the person, or whoever manages
// their profile, may open these: the database's row-level security has the same rule.
//   PR2–PR4  who is in the plan, what each may see or do, and taking it back
//   PR7      documents for a doctor, by link or QR code (the doctor's page is shared-page.ts)
//   PR10     who opened the record, and what was shared
import { createHash, randomBytes } from 'node:crypto';

import { Hono } from 'hono';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import type { Person } from '../people.ts';
import { summarySections, type HealthSummary } from '../summary.ts';
import { personOr404 } from './person.ts';

export const sharingRoutes = new Hono<AuthEnv>();

async function mine(db: Db, userId: string, id: string): Promise<Person> {
  const person = await personOr404(db, userId, id);
  if (person.relation !== 'self' && person.relation !== 'managed') throw notFound();
  return person;
}

// ---------- PR2–PR4: access ----------
/** What a person can switch on for someone else. One switch may stand for several database scopes. */
const parts = {
  record: ['view_passport'],
  documents: ['view_documents'],
  manage: ['manage_timeline'],
  arrange: ['request_actions', 'act_by_phone', 'share_insurance_card'],
  approve: ['approve_actions'],
} as const;
type Part = keyof typeof parts;
const partIds = Object.keys(parts) as Part[];
const Access = z.object({ parts: z.array(z.enum(partIds as [Part, ...Part[]])).max(partIds.length) });

sharingRoutes.get('/:id/access', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const rows = (await db.query(
      `SELECT u.id, u.display_name AS name, m.role, g.scopes, g.created_at
       FROM usra.household_members m JOIN usra.users u ON u.id = m.user_id
       LEFT JOIN usra.access_grants g ON g.person_id = $1 AND g.grantee_user_id = u.id AND g.revoked_at IS NULL
                                      AND (g.expires_at IS NULL OR g.expires_at > now())
       WHERE m.household_id = $2 ORDER BY m.created_at, u.display_name`, [person.id, person.householdId])).rows;
    return {
      person: { id: person.id, name: person.name, relation: person.relation },
      members: rows.map((r) => ({
        userId: r.id, name: r.name ?? 'Someone', startedPlan: r.role === 'owner', you: r.id === userId,
        since: r.created_at, parts: partIds.filter((p) => (r.scopes ?? []).includes(parts[p][0])),
      })),
    };
  }));
});

/** Sets what one member may see or do. An empty list takes all access back, at once. */
sharingRoutes.put('/:id/access/:userId', async (c) => {
  const userId = c.get('userId');
  const other = c.req.param('userId');
  const parsed = Access.safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(other).success) throw notFound();
  if (!parsed.success) throw bad('Choose what to share.');
  const wanted = new Set(parsed.data.parts);
  if (wanted.size && !wanted.has('record')) throw bad('To share anything, share the health record first.');
  await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    if (other === userId) throw bad('You already have your own access.');
    const member = await db.query(`SELECT 1 FROM usra.household_members WHERE household_id = $1 AND user_id = $2`, [person.householdId, other]);
    if (!member.rowCount) throw bad('That person isn’t in your family plan.');
    const now = (await db.query(
      `SELECT id, scopes FROM usra.access_grants WHERE person_id = $1 AND grantee_user_id = $2 AND revoked_at IS NULL FOR UPDATE`, [person.id, other])).rows[0];
    const had: string[] = now?.scopes ?? [];
    // A switch that was on and stays on keeps exactly what was agreed before; it never adds to it.
    const scopes = partIds.filter((p) => wanted.has(p)).flatMap((p) =>
      (had.includes(parts[p][0]) ? parts[p].filter((s) => had.includes(s)) : [...parts[p]]));
    if (scopes.length === had.length && scopes.every((s) => had.includes(s))) return;
    // A grant is never edited: the old one ends and a new one starts, so the history stays true.
    if (now) await db.query(`UPDATE usra.access_grants SET revoked_at = now(), revoked_by_user_id = $2 WHERE id = $1`, [now.id, userId]);
    if (scopes.length) {
      await db.query(
        `INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id) VALUES ($1, $2, $3, $4, $5)`,
        [person.householdId, person.id, other, scopes, userId]);
    }
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: scopes.length ? 'access.changed' : 'access.stopped', type: 'user', id: other });
  });
  return c.json({ ok: true });
});

// ---------- PR7: a link for a doctor ----------
export const tokenHash = (token: string) => createHash('sha256').update(token).digest();
const NewShare = z.object({
  documentIds: z.array(z.uuid()).max(20).default([]),
  /** PR8: the one-page summary, put together when the doctor opens the link. */
  summary: z.boolean().default(false),
  recipient: z.string().trim().max(150).optional(),
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(1),
}).refine((s) => s.summary || s.documentIds.length > 0);

sharingRoutes.get('/:id/shares', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const documents = (await db.query(
      `SELECT id, coalesce(title, original_filename, 'Document') AS title, to_char(coalesce(document_date, created_at::date), 'YYYY-MM-DD') AS date
       FROM usra.inbox_items WHERE person_id = $1 AND status = 'filed' AND file_deleted_at IS NULL
       ORDER BY coalesce(document_date, created_at::date) DESC`, [person.id])).rows;
    const shares = (await db.query(
      `SELECT s.id, s.recipient_label AS recipient, s.created_at AS "createdAt", s.expires_at AS "expiresAt", s.include_summary AS summary,
              (SELECT array_agg(coalesce(i.title, i.original_filename, 'Document') ORDER BY i.document_date DESC NULLS LAST)
               FROM usra.document_share_items x JOIN usra.inbox_items i ON i.id = x.inbox_item_id WHERE x.share_id = s.id) AS documents,
              (SELECT max(a.occurred_at) FROM usra.audit_events a WHERE a.action = 'share.opened' AND a.person_id = s.person_id AND a.object_id = s.id::text) AS "lastOpened"
       FROM usra.document_shares s WHERE s.person_id = $1 AND s.revoked_at IS NULL AND s.expires_at > now() ORDER BY s.created_at DESC`, [person.id])).rows;
    return { person: { id: person.id, name: person.name }, documents, shares: shares.map((s) => ({ ...s, documents: s.documents ?? [] })) };
  }));
});

/** The secret part of the link is returned once and never stored: the database keeps only its hash. */
sharingRoutes.post('/:id/shares', async (c) => {
  const userId = c.get('userId');
  const parsed = NewShare.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Pick the summary or at least one document, and how long the link should work.');
  const ids = [...new Set(parsed.data.documentIds)];
  const token = randomBytes(32).toString('base64url');
  const share = await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const ok = await db.query(
      `SELECT id FROM usra.inbox_items WHERE id = ANY($1) AND person_id = $2 AND status = 'filed' AND file_deleted_at IS NULL`, [ids, person.id]);
    if (ok.rowCount !== ids.length) throw bad('One of those documents can’t be shared. Choose again.');
    const row = (await db.query(
      `INSERT INTO usra.document_shares (household_id, person_id, recipient_label, token_sha256, created_by_user_id, expires_at, include_summary)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6), $7) RETURNING id, expires_at`,
      [person.householdId, person.id, parsed.data.recipient || null, tokenHash(token), userId, parsed.data.days, parsed.data.summary])).rows[0];
    for (const id of ids) {
      await db.query(`INSERT INTO usra.document_share_items (household_id, share_id, inbox_item_id) VALUES ($1, $2, $3)`, [person.householdId, row.id, id]);
    }
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'share.created', type: 'document_share', id: row.id, details: { documents: ids.length, summary: parsed.data.summary } });
    return row;
  });
  return c.json({ id: share.id, path: `/s/${token}`, expiresAt: share.expires_at }, 201);
});

sharingRoutes.delete('/:id/shares/:shareId', async (c) => {
  const userId = c.get('userId');
  const shareId = c.req.param('shareId');
  if (!z.uuid().safeParse(shareId).success) throw notFound();
  await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const r = await db.query(
      `UPDATE usra.document_shares SET revoked_at = now(), revoked_by_user_id = $3 WHERE id = $1 AND person_id = $2 AND revoked_at IS NULL`, [shareId, person.id, userId]);
    if (!r.rowCount) throw notFound();
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'share.cancelled', type: 'document_share', id: shareId });
  });
  return c.json({ ok: true });
});

/** PR8: what the doctor would see now, for the family to read before they share it. */
sharingRoutes.get('/:id/summary', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const born = (await db.query(`SELECT date_of_birth FROM usra.person_basics() WHERE person_id = $1`, [person.id])).rows[0]?.date_of_birth ?? null;
    const summary = (await db.query(`SELECT usra.health_summary($1) AS s`, [person.id])).rows[0].s as HealthSummary;
    return { person: { id: person.id, name: person.name, born }, sections: summarySections(summary) };
  }));
});

// ---------- PR10: what happened ----------
/** In plain words. `privacy` = someone looked, or something was shared: shown first in the app. */
const said: Record<string, { text: string; privacy?: true }> = {
  'passport.viewed': { text: 'Opened the record', privacy: true },
  'coverage.number_shown': { text: 'Looked at the full insurance number', privacy: true },
  'share.created': { text: 'Made a link for a doctor', privacy: true },
  'share.opened': { text: 'Someone opened the shared link', privacy: true },
  'share.cancelled': { text: 'Cancelled a shared link', privacy: true },
  'pass.created': { text: 'Made a pass for a helper', privacy: true },
  'pass.opened': { text: 'Someone opened a helper’s pass', privacy: true },
  'pass.cancelled': { text: 'Cancelled a helper’s pass', privacy: true },
  'access.changed': { text: 'Changed what is shared', privacy: true },
  'access.stopped': { text: 'Stopped sharing', privacy: true },
  'action.approved': { text: 'Approved a request', privacy: true },
  'action.declined': { text: 'Said no to a request' },
  'action.snoozed': { text: 'Put a request off until later' },
  'action.stopped': { text: 'Stopped a request' },
  'task.help_asked': { text: 'Asked a person at Usra to help', privacy: true },
  'task.help_ended': { text: 'Stopped asking Usra’s team for help' },
  'ops.claimed': { text: 'Started helping with a task', privacy: true },
  'ops.opened_details': { text: 'Looked at the date of birth and insurance number', privacy: true },
  'ops.suggested': { text: 'Suggested a time' },
  'ops.replied': { text: 'Wrote to you about a task' },
  'repeat.stopped': { text: 'Stopped a repeat order' },
  'form.filled': { text: 'Filled in a form from the record', privacy: true },
  'simple.on': { text: 'Turned on the simple page', privacy: true },
  'simple.off': { text: 'Turned off the simple page', privacy: true },
  'task.started': { text: 'Asked Usra to arrange something' },
  'passport.allergies_changed': { text: 'Changed the allergies' },
  'passport.fact_added': { text: 'Added something to the record' },
  'passport.fact_changed': { text: 'Corrected something in the record' },
  'passport.fact_removed': { text: 'Took something out of the record' },
  'supply.added': { text: 'Added a medicine' },
  'supply.refilled': { text: 'Noted a new pack of a medicine' },
  'supply.stopped': { text: 'Stopped tracking a medicine' },
  'inbox.added': { text: 'Added a document' },
  'inbox.read': { text: 'Read a document' },
  'inbox.owner_set': { text: 'Said who a document is for' },
  'inbox.filed': { text: 'Filed a document' },
  'inbox.removed': { text: 'Removed a document' },
  'timeline.added': { text: 'Added to the calendar' },
  'timeline.changed': { text: 'Changed a calendar entry' },
  'timeline.done': { text: 'Marked a calendar entry as done' },
  'timeline.cancelled': { text: 'Cancelled a calendar entry' },
  'timeline.scheduled': { text: 'Put a calendar entry back' },
  'reminder.remind': { text: 'Asked for a reminder' },
  'reminder.later': { text: 'Asked to be reminded later' },
  'reminder.got_it': { text: 'Answered a reminder' },
  'reminder.stop': { text: 'Turned a reminder off' },
};

sharingRoutes.get('/:id/activity', async (c) => {
  const userId = c.get('userId');
  const only = c.req.query('show') === 'privacy' ? Object.keys(said).filter((a) => said[a].privacy) : Object.keys(said);
  return c.json(await asUser(userId, async (db) => {
    const person = await mine(db, userId, c.req.param('id'));
    const rows = (await db.query(
      `SELECT e.id, e.occurred_at, e.actor_kind, e.actor_user_id, e.action, e.object_id, u.display_name AS actor,
              coalesce(s.recipient_label, h.helper_label, cp.name, g.display_name, i.title, t.title, k.title, e.details->>'form') AS about, e.details->>'reason' AS reason, e.details->'discloses' AS discloses
       FROM usra.audit_events e
       LEFT JOIN usra.users u ON u.id = e.actor_user_id
       LEFT JOIN usra.document_shares s ON e.object_type = 'document_share' AND s.id::text = e.object_id
       LEFT JOIN usra.helper_passes h ON e.object_type = 'helper_pass' AND h.id::text = e.object_id
       LEFT JOIN usra.actions a ON e.action LIKE 'action.%' AND a.id::text = e.object_id
       LEFT JOIN usra.counterparties cp ON cp.id = a.counterparty_id
       LEFT JOIN usra.users g ON e.action LIKE 'access.%' AND g.id::text = e.object_id
       LEFT JOIN usra.inbox_items i ON e.object_type = 'inbox_item' AND i.id::text = e.object_id
       LEFT JOIN usra.timeline_events t ON e.object_type = 'timeline_event' AND t.id::text = e.object_id
       LEFT JOIN usra.tasks k ON e.object_type = 'task' AND k.id::text = e.object_id
       WHERE e.person_id = $1 AND e.action = ANY($2) ORDER BY e.occurred_at DESC, e.id DESC LIMIT 200`, [person.id, only])).rows;
    const items: { id: string; at: string; who: string; text: string; about: string | null; shared: string[] }[] = [];
    let last: (typeof rows)[number] | undefined;
    for (const r of rows) {
      // The doctor's page and the documents on it are logged one by one: a few minutes of reading is one line here.
      const same = last && last.action === r.action && last.object_id === r.object_id && last.actor_user_id === r.actor_user_id
        && new Date(last.occurred_at).getTime() - new Date(r.occurred_at).getTime() < 10 * 60_000;
      last = r;
      if (same) continue;
      items.push({
        id: String(r.id), at: r.occurred_at, text: said[r.action].text, about: [r.about, r.reason ? `Reason: ${r.reason}` : null].filter(Boolean).join(' · ') || null,
        who: r.actor_kind === 'agent' ? 'Usra' : r.actor_kind === 'ops' ? 'A person at Usra' : r.actor_kind === 'user' ? (r.actor_user_id === userId ? 'You' : r.actor ?? 'Someone') : 'Through the link',
        shared: r.action === 'action.approved' ? r.discloses ?? [] : [],
      });
    }
    return { person: { id: person.id, name: person.name }, items: items.slice(0, 100) };
  }));
});

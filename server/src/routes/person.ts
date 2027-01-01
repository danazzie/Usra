import { Hono } from 'hono';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { orderStates } from '../orders.ts';
import { can, listPeople, type Person } from '../people.ts';
import { documentGroup, documentLabel, foundKinds, groupOf, recordGroups } from '../record-groups.ts';
import { calendar, localDate } from './week.ts';

export const personRoutes = new Hono<AuthEnv>();

const originLabel = (origin: string, by: string | null, myId: string, at: Date) => {
  const when = at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Qatar' });
  if (origin === 'self_entered') return by === myId ? `You added this · ${when}` : `Added by hand · ${when}`;
  if (origin === 'voice_note') return `From a voice note · ${when}`;
  return `From a document · ${when}`;
};

export async function personOr404(db: Db, userId: string, id: string): Promise<Person> {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const person = (await listPeople(db, userId)).find((p) => p.id === id);
  if (!person) throw notFound();
  return person;
}

const listWords = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`);

function accessPoints(person: Person, _all: Person[]): { title: string; points: string[] } {
  if (person.relation === 'self') {
    return { title: 'Who can see this', points: ['Only you, and the people you choose to share with.', 'Usra asks before sharing any of it.'] };
  }
  if (person.relation === 'managed') {
    return { title: 'Who can see this', points: [`You manage ${person.name}’s record${person.isMinor ? ` because ${person.name} is a child` : ''}.`, 'Usra asks you before sharing any of it.'] };
  }
  const parts = [
    can(person, 'manage_timeline') ? 'appointments' : null,
    can(person, 'view_passport') ? 'medicines' : null,
    can(person, 'view_documents') ? 'documents' : null,
  ].filter(Boolean);
  return {
    title: `What ${person.name} shares with you`,
    points: [
      `Their ${listWords(parts as string[])}.`,
      ...(can(person, 'act_by_phone') ? [`Usra can contact clinics for ${person.name}. They agreed to this.`] : []),
      `${person.name} decides what you see, and can change it any time.`,
    ],
  };
}

/** PR10: when someone else opens a shared record, the person can see it. Once an hour is enough. */
async function noteVisit(db: Db, userId: string, person: Person) {
  if (person.relation !== 'shared') return;
  const recent = await db.query(
    `SELECT 1 FROM usra.audit_events WHERE person_id = $1 AND actor_user_id = $2 AND action = 'passport.viewed' AND occurred_at > now() - interval '1 hour' LIMIT 1`, [person.id, userId]);
  if (!recent.rowCount) await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'passport.viewed', type: 'person', id: person.id });
}

personRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const all = await listPeople(db, userId);
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!person.canOpen) throw notFound();
    await noteVisit(db, userId, person);

    const facts = (await db.query(
      `SELECT id, kind, value, origin, approved_by_user_id, approved_at, medical_field, result_type, occurred_on, value_edited_at
       FROM usra.passport_facts WHERE person_id = $1 AND status = 'active' ORDER BY occurred_on DESC NULLS LAST, approved_at DESC`,
      [person.id])).rows;
    const allergyFacts = facts.filter((f) => f.kind === 'allergy');
    const noneKnown = allergyFacts.find((f) => f.value.none_known);
    const allergies = {
      status: allergyFacts.length === 0 ? 'not_recorded' : noneKnown && allergyFacts.length === 1 ? 'none_known' : 'listed',
      items: allergyFacts.filter((f) => !f.value.none_known).map((f) => ({ id: f.id, name: f.value.name ?? f.value.label, reaction: f.value.reaction ?? f.value.details ?? null })),
      source: allergyFacts[0] ? originLabel(allergyFacts[0].origin, allergyFacts[0].approved_by_user_id, userId, allergyFacts[0].approved_at) : null,
    };
    const conditions = facts.filter((f) => f.kind === 'condition').map((f) => ({
      id: f.id, name: f.value.name ?? f.value.label, details: f.value.details ?? null, source: originLabel(f.origin, f.approved_by_user_id, userId, f.approved_at),
    }));
    // HR4: medicines typed in without a count. Those with one are supplies, below.
    const medicines = facts.filter((f) => f.kind === 'medication' && f.origin === 'self_entered').map((f) => ({
      id: f.id, name: f.value.label ?? f.value.name, details: f.value.details ?? null, source: originLabel(f.origin, f.approved_by_user_id, userId, f.approved_at),
    }));

    const today = localDate(new Date(), 'Asia/Qatar');
    const until = localDate(new Date(Date.now() + 13 * 86400_000), 'Asia/Qatar');
    const upcoming = (await calendar(db, userId, today, until)).filter((i) => i.personId === person.id && !i.past);

    const supplyRows = (await db.query(
      `SELECT id, kind, name, directions_as_written, unit, quantity, use_per_day, runs_out_on, expires_on, status
       FROM usra.supplies WHERE person_id = $1 AND status <> 'stopped' ORDER BY name`, [person.id])).rows;
    const orders = await orderStates(db, supplyRows.map((s) => s.id));
    const supplies = supplyRows.map((s) => ({
      id: s.id, kind: s.kind, name: s.name, directions: s.directions_as_written,
      runsOutOn: s.runs_out_on ? localDate(s.runs_out_on, 'Asia/Qatar') : null,
      expiresOn: s.expires_on ? localDate(s.expires_on, 'Asia/Qatar') : null,
      paused: s.status === 'paused',
      // MS4: only medicines, and only for someone who may ask.
      canOrder: s.kind === 'medicine' && s.status === 'active' && can(person, 'request_actions'), order: orders.get(s.id)!,
      canRepeat: s.kind === 'medicine' && s.status === 'active' && s.use_per_day !== null && can(person, 'request_actions'),
    }));

    const documents = can(person, 'view_documents') ? (await db.query(
      `SELECT id, title, original_filename, content_type, source_channel, document_date, created_at, status, ${foundKinds}
       FROM usra.inbox_items i WHERE person_id = $1 AND status <> 'rejected' ORDER BY coalesce(document_date, created_at::date) DESC`,
      [person.id])).rows.map((d) => ({
      id: d.id, title: d.title ?? d.original_filename ?? 'Document', contentType: d.content_type, channel: d.source_channel,
      date: d.document_date ? localDate(d.document_date, 'Asia/Qatar') : localDate(d.created_at, 'Asia/Qatar'), status: d.status,
      group: documentGroup(d.found_kinds), groupLabel: documentLabel(d.found_kinds),
    })) : null;

    const coverage = (await db.query(
      `SELECT id, insurer_name, plan_name, member_number, valid_until FROM usra.coverages
       WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [person.id])).rows[0] ?? null;

    // How much is in each part of the record, for the links on this page. (views is defined below; it is a const read at request time.)
    const counts = Object.fromEntries(Object.entries(views).map(([v, kinds]) => [v, facts.filter((f) => kinds.includes(f.kind)).length]));

    return {
      person, allergies, conditions, medicines, upcoming, supplies, documents, counts,
      coverage: coverage && {
        // IC1: only the last two characters leave the server unless the person asks.
        id: coverage.id, insurer: coverage.insurer_name, plan: coverage.plan_name, numberEnd: String(coverage.member_number).replace(/\s/g, '').slice(-2),
        validUntil: coverage.valid_until ? localDate(coverage.valid_until, 'Asia/Qatar') : null,
      },
      access: accessPoints(person, all),
      canEdit: can(person, 'manage_timeline'), canRequest: can(person, 'request_actions'),
    };
  }));
});

/** HR3: replace the allergy list. none: true records "none known", which is not the same as nothing recorded. */
personRoutes.put('/:id/allergies', async (c) => {
  const userId = c.get('userId');
  const parsed = z.union([
    z.object({ none: z.literal(true) }),
    z.object({ items: z.array(z.object({ name: z.string().trim().min(1).max(120), reaction: z.string().trim().max(200).optional() })).min(1).max(20) }),
  ]).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Give at least one allergy, or say none are known.');
  await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    await db.query(
      `UPDATE usra.passport_facts SET status = 'archived', archived_at = now()
       WHERE person_id = $1 AND kind = 'allergy' AND status = 'active'`, [person.id]);
    const values = 'none' in parsed.data ? [{ none_known: true }] : parsed.data.items.map((i) => ({ name: i.name, ...(i.reaction ? { reaction: i.reaction } : {}) }));
    for (const value of values) {
      await db.query(
        `INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id)
         VALUES ($1, $2, 'allergy', $3, $4)`, [person.householdId, person.id, value, userId]);
    }
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type)
       VALUES ($1, 'user', $2, $3, 'passport.allergies_changed', 'person')`, [person.householdId, userId, person.id]);
  });
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Milestone 3: the full record. HR5 vaccination card, HR6 by field, HR7 results
// by type, HR8 time filter, IC1 card number on request.
// ---------------------------------------------------------------------------

const views: Record<string, string[]> = { all: Object.values(recordGroups).flat(), ...recordGroups };
const kindNames: Record<string, string> = {
  test_result: 'Result', immunisation_record: 'Vaccination', visit: 'Visit', check_up: 'Check-up', appointment: 'Appointment',
  referral: 'Referral', medication: 'Medicine', prescription_optical: 'Glasses or lenses', instruction: 'Instruction', contact: 'Contact',
  condition: 'Condition', observation: 'Note', order: 'Order', coverage: 'Insurance', renewal: 'Renewal',
};
const sinceDays: Record<string, number | null> = { '3m': 92, '1y': 366, all: null };

personRoutes.get('/:id/records', async (c) => {
  const userId = c.get('userId');
  const q = z.object({
    view: z.enum(['all', 'vaccinations', 'visits', 'results', 'medicines', 'other']).default('all'),
    since: z.enum(['3m', '1y', 'all']).default('all'),
    field: z.string().regex(/^[a-z_]{2,40}$/).optional(),
    type: z.string().regex(/^[a-z_]{2,40}$/).optional(),
  }).safeParse(c.req.query());
  if (!q.success) throw bad('That filter isn’t known.');
  const { view, since, field, type } = q.data;
  return c.json(await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!person.canOpen || !can(person, 'view_passport')) throw notFound();
    await noteVisit(db, userId, person);
    const today = localDate(new Date(), 'Asia/Qatar');
    const days = sinceDays[since];
    const from = days === null ? null : localDate(new Date(Date.now() - days * 86400_000), 'Asia/Qatar');
    // Everything in this view and time span; field and type are filtered below so the chips can show counts.
    const rows = (await db.query(
      `SELECT f.id, f.kind, f.value, f.origin, f.approved_by_user_id, f.approved_at, f.occurred_on, f.value_edited_at,
              f.medical_field, mf.display_name AS field_name, f.result_type, rt.display_name AS type_name,
              i.id AS document_id, coalesce(i.title, i.original_filename) AS document_title, i.status AS document_status
       FROM usra.passport_facts f
       LEFT JOIN usra.medical_fields mf ON mf.code = f.medical_field
       LEFT JOIN usra.result_types rt ON rt.code = f.result_type
       LEFT JOIN usra.extracted_items e ON e.id = f.extracted_item_id
       LEFT JOIN usra.inbox_items i ON i.id = e.inbox_item_id
       WHERE f.person_id = $1 AND f.status = 'active' AND f.kind = ANY($2)
         AND ($3::date IS NULL OR f.occurred_on >= $3::date)
       ORDER BY f.occurred_on DESC NULLS LAST, f.approved_at DESC`,
      [person.id, views[view], from])).rows;

    const count = (key: 'medical_field' | 'result_type', name: 'field_name' | 'type_name', list: typeof rows) => {
      const seen = new Map<string, { code: string; name: string; count: number }>();
      for (const r of list) if (r[key]) seen.set(r[key], { code: r[key], name: r[name], count: (seen.get(r[key])?.count ?? 0) + 1 });
      return [...seen.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    };
    const byField = field ? rows.filter((r) => r.medical_field === field) : rows;
    const shown = type ? byField.filter((r) => r.result_type === type) : byField;
    return {
      person: { id: person.id, name: person.name },
      view, since, field: field ?? null, type: type ?? null,
      fields: count('medical_field', 'field_name', rows),
      resultTypes: count('result_type', 'type_name', byField.filter((r) => r.kind === 'test_result')),
      items: shown.map((r) => ({
        id: r.id, kind: r.kind, group: groupOf(r.kind), kindName: kindNames[r.kind] ?? 'Note',
        label: r.value.label ?? r.value.name ?? kindNames[r.kind] ?? 'Note',
        date: r.occurred_on ? localDate(r.occurred_on, 'Asia/Qatar') : null,
        upcoming: !!r.occurred_on && localDate(r.occurred_on, 'Asia/Qatar') > today,
        place: r.value.place ?? null, details: r.value.details ?? null,
        field: r.medical_field ? { code: r.medical_field, name: r.field_name } : null,
        resultType: r.result_type ? { code: r.result_type, name: r.type_name } : null,
        source: r.document_id && r.document_status !== 'rejected' ? { documentId: r.document_id, title: r.document_title } : null,
        sourceLabel: originLabel(r.origin, r.approved_by_user_id, userId, r.approved_at),
        edited: !!r.value_edited_at,
        canRemove: can(person, 'manage_timeline'),
      })),
      canAdd: can(person, 'manage_timeline'),
    };
  }));
});

/** HR5: add a past vaccination, visit or result by hand, for example from a paper card. */
personRoutes.post('/:id/records', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({
    kind: z.enum(['immunisation_record', 'visit', 'test_result']),
    label: z.string().trim().min(1).max(200),
    date: z.iso.date(),
    place: z.string().trim().max(300).optional(),
    details: z.string().trim().max(2000).optional(),
    field: z.string().regex(/^[a-z_]{2,40}$/).optional(),
    resultType: z.string().regex(/^[a-z_]{2,40}$/).optional(),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Give a name and a date like 2026-03-14.');
  const r = parsed.data;
  const today = localDate(new Date(), 'Asia/Qatar');
  if (r.date > today) throw bad('Use the calendar for things that haven’t happened yet.');
  const id = await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const value = { label: r.label, ...(r.place ? { place: r.place } : {}), ...(r.details ? { details: r.details } : {}) };
    const row = (await db.query(
      `INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, result_type, occurred_on)
       VALUES ($1, $2, $3, $4, 'self_entered', $5, $6, $7, $8) RETURNING id`,
      [person.householdId, person.id, r.kind, value, userId, r.field ?? null, r.kind === 'test_result' ? (r.resultType ?? 'other') : null, r.date],
    ).catch((e) => { if (e.code === '23503') throw bad('That field or test type isn’t known.'); throw e; })).rows[0];
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
       VALUES ($1, 'user', $2, $3, 'passport.fact_added', 'passport_fact', $4)`, [person.householdId, userId, person.id, row.id]);
    return row.id as string;
  });
  return c.json({ id }, 201);
});

/** HR4: an ongoing condition, in the person's words. Usra adds no meaning to it. */
const Condition = z.object({ name: z.string().trim().min(1).max(200), details: z.string().trim().max(2000).optional() });

personRoutes.post('/:id/conditions', async (c) => {
  const userId = c.get('userId');
  const parsed = Condition.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Write the name of the condition.');
  const { name, details } = parsed.data;
  const id = await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const same = await db.query(
      `SELECT 1 FROM usra.passport_facts WHERE person_id = $1 AND kind = 'condition' AND status = 'active' AND lower(coalesce(value->>'name', value->>'label')) = lower($2)`, [person.id, name]);
    if (same.rowCount) throw bad('That’s already in the record.');
    const row = (await db.query(
      `INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id) VALUES ($1, $2, 'condition', $3, 'self_entered', $4) RETURNING id`,
      [person.householdId, person.id, { name, label: name, ...(details ? { details } : {}) }, userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'passport.fact_added', type: 'passport_fact', id: row.id });
    return row.id as string;
  });
  return c.json({ id }, 201);
});

/** HR4: correct a condition or a medicine. What a document said stays with the document. */
personRoutes.patch('/:id/records/:factId', async (c) => {
  const userId = c.get('userId');
  const factId = c.req.param('factId');
  const parsed = Condition.safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(factId).success) throw notFound();
  if (!parsed.success) throw bad('Write a name.');
  const { name, details } = parsed.data;
  await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const done = await db.query(
      `UPDATE usra.passport_facts
          SET value = (value - 'details') || jsonb_build_object('label', $3::text) || CASE WHEN value ? 'name' THEN jsonb_build_object('name', $3::text) ELSE '{}' END
                      || CASE WHEN $4::text IS NULL THEN '{}' ELSE jsonb_build_object('details', $4::text) END
        WHERE id = $1 AND person_id = $2 AND status = 'active' AND kind IN ('condition', 'medication')`, [factId, person.id, name, details || null]);
    if (!done.rowCount) throw notFound();
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'passport.fact_changed', type: 'passport_fact', id: factId });
  });
  return c.json({ ok: true });
});

/** Take something out of the record. It is archived, not erased, so the history stays honest. */
personRoutes.delete('/:id/records/:factId', async (c) => {
  const userId = c.get('userId');
  const factId = c.req.param('factId');
  if (!z.uuid().safeParse(factId).success) throw notFound();
  await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!can(person, 'manage_timeline')) throw notFound();
    const done = await db.query(
      `UPDATE usra.passport_facts SET status = 'archived', archived_at = now()
       WHERE id = $1 AND person_id = $2 AND status = 'active' AND kind <> 'allergy'`, [factId, person.id]);
    if (done.rowCount === 0) throw notFound();
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
       VALUES ($1, 'user', $2, $3, 'passport.fact_removed', 'passport_fact', $4)`, [person.householdId, userId, person.id, factId]);
  });
  return c.json({ ok: true });
});

/** IC1: the full card number only on request, and every look is logged. */
personRoutes.post('/:id/coverage/number', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await personOr404(db, userId, c.req.param('id'));
    if (!person.canOpen || !can(person, 'view_passport')) throw notFound();
    const row = (await db.query(
      `SELECT id, member_number FROM usra.coverages WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
      [person.id])).rows[0];
    if (!row) throw notFound();
    await db.query(
      `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
       VALUES ($1, 'user', $2, $3, 'coverage.number_shown', 'coverage', $4)`, [person.householdId, userId, person.id, row.id]);
    return { memberNumber: row.member_number as string };
  }));
});

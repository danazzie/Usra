// Fill in a form: Usra copies what the record says, the person checks it, and prints it. Usra sends it nowhere.
import { Hono } from 'hono';
import { html } from 'hono/html';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser, type Db } from '../db.ts';
import { bad, notFound } from '../errors.ts';
import { fieldsOf, fillForm, templates, type Answer } from '../forms.ts';
import { can } from '../people.ts';
import { checkLink, signedLink } from '../storage.ts';
import { personOr404 } from './person.ts';
import { page, PAGE_CSP, privatePage } from './shared-page.ts';

export const personFormRoutes = new Hono<AuthEnv>();
export const formRoutes = new Hono<AuthEnv>();
export const formPage = new Hono();
const uuid = z.uuid();
const gapsIn = (answers: Answer[]) => answers.filter((a) => !a.value.trim()).length;

const allowed = async (db: Db, userId: string, id: string) => {
  const person = await personOr404(db, userId, id);
  if (!can(person, 'view_passport') || !can(person, 'manage_timeline')) throw notFound();
  return person;
};

personFormRoutes.get('/:id/forms', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const person = await allowed(db, userId, c.req.param('id'));
    const rows = (await db.query(`SELECT id, template_id, answers, checked_at, created_at FROM usra.forms WHERE person_id = $1 ORDER BY created_at DESC LIMIT 20`, [person.id])).rows;
    return {
      person: { id: person.id, name: person.name },
      templates: Object.entries(templates).filter(([, t]) => !t.children || person.isMinor).map(([id, t]) => ({ id, title: t.title, from: t.from })),
      forms: rows.filter((r) => templates[r.template_id]).map((r) => ({ id: r.id, title: templates[r.template_id].title, from: templates[r.template_id].from, at: r.created_at, gaps: gapsIn(r.answers), checked: !!r.checked_at })),
    };
  }));
});

personFormRoutes.post('/:id/forms', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ templateId: z.enum(Object.keys(templates) as [string, ...string[]]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('Choose a form.');
  const id = await asUser(userId, async (db) => {
    const person = await allowed(db, userId, c.req.param('id'));
    if (templates[parsed.data.templateId].children && !person.isMinor) throw bad('That form is for a child.');
    const answers = await fillForm(db, person, parsed.data.templateId);
    const row = (await db.query(`INSERT INTO usra.forms (household_id, person_id, template_id, answers, created_by_user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [person.householdId, person.id, parsed.data.templateId, JSON.stringify(answers), userId])).rows[0];
    await logged(db, { householdId: person.householdId, userId, personId: person.id, action: 'form.filled', type: 'form', id: row.id, details: { form: templates[parsed.data.templateId].title } });
    return row.id as string;
  });
  return c.json({ id }, 201);
});

const formOr404 = async (db: Db, id: string) => {
  const f = uuid.safeParse(id).success ? (await db.query(`SELECT f.*, p.display_name FROM usra.forms f JOIN usra.persons p ON p.id = f.person_id WHERE f.id = $1`, [id])).rows[0] : null;
  if (!f || !templates[f.template_id]) throw notFound();
  return f;
};

formRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  return c.json(await asUser(userId, async (db) => {
    const f = await formOr404(db, c.req.param('id')), t = templates[f.template_id], answers = f.answers as Answer[];
    return {
      id: f.id, personId: f.person_id, personName: f.display_name, title: t.title, from: t.from, checked: !!f.checked_at, gaps: gapsIn(answers),
      print: signedLink('/f', f.id, userId),
      sections: t.sections.map((s) => ({
        title: s.title,
        fields: s.fields.map((field) => {
          const a = answers.find((x) => x.key === field.key);
          return { key: field.key, label: field.label, long: !!field.long, value: a?.value ?? '', source: a?.edited ? { text: 'Written by you', documentId: null } : a?.source ?? null, hint: field.yours ?? 'Not in the record.' };
        }),
      })),
    };
  }));
});

/** The person's own words win. Any change means it needs reading again. */
formRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ answers: z.record(z.string().max(40), z.string().max(2000)).optional(), checked: z.literal(true).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad('One of the answers is too long.');
  await asUser(userId, async (db) => {
    const f = await formOr404(db, c.req.param('id')), given = parsed.data.answers ?? {};
    const known = new Set(fieldsOf(templates[f.template_id]).map((x) => x.key));
    if (Object.keys(given).some((k) => !known.has(k))) throw bad('That isn’t on this form.');
    const answers = (f.answers as Answer[]).map((a) => (given[a.key] === undefined || given[a.key] === a.value ? a : { ...a, value: given[a.key].trim(), edited: true }));
    const changed = answers.some((a, i) => a !== f.answers[i]);
    await db.query(`UPDATE usra.forms SET answers = $2, checked_at = CASE WHEN $3 THEN now() WHEN $4 THEN NULL ELSE checked_at END WHERE id = $1`, [f.id, JSON.stringify(answers), !!parsed.data.checked, changed]);
  });
  return c.json({ ok: true });
});

formRoutes.delete('/:id', async (c) => {
  await asUser(c.get('userId'), async (db) => { const f = await formOr404(db, c.req.param('id')); await db.query(`DELETE FROM usra.forms WHERE id = $1`, [f.id]); });
  return c.json({ ok: true });
});

/** The form on one page, to print or save. Opened in a new tab, so it uses a short signed link, like a document's file. */
formPage.use('*', privatePage);
formPage.get('/:id', async (c) => {
  const id = c.req.param('id'), { u, e, s } = c.req.query();
  c.header('content-security-policy', PAGE_CSP);
  if (!checkLink(id, u, e, s)) return c.html(page('Form not available', html`<h1>This link has expired</h1><p>Open the form in Usra again.</p>`), 403);
  const f = await asUser(u!, (db) => formOr404(db, id)), t = templates[f.template_id], answers = new Map((f.answers as Answer[]).map((a) => [a.key, a.value]));
  return c.html(page(`${t.title} for ${f.display_name}`, html`<h1>${t.title}</h1><p>${t.from}</p>
    ${f.checked_at ? '' : html`<p><strong>Not checked yet. Read every answer before you use it.</strong></p>`}
    ${t.sections.map((x) => html`<h2>${x.title}</h2><dl>${x.fields.map((field) => html`<dt>${field.label}</dt><dd>${answers.get(field.key) || html`<span style="display:block;border-bottom:1px solid #2b1a1d;height:28px"></span>`}</dd>`)}</dl>`)}
    <p>Filled from the family’s own record in Usra. To print it, use your browser’s Print.</p>`));
});

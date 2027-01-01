// PR6: one question at a time, in large text, for someone who doesn't want to learn the app. The person turns it on
// for their own phone. It answers requests about that person and opens nothing else. Opening it changes nothing:
// every answer is a button, and a yes is asked twice.
import { Hono } from 'hono';
import { html } from 'hono/html';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { logged } from '../audit.ts';
import type { AuthEnv } from '../auth.ts';
import { asAgent, asUser, tx } from '../db.ts';
import { runDue } from '../agents/actions.ts';
import { bad } from '../errors.ts';
import { HTTPException } from 'hono/http-exception';
import { listPeople } from '../people.ts';
import { page, PAGE_CSP, privatePage } from './shared-page.ts';
import { tokenHash } from './sharing.ts';
import { decideAction } from './tasks.ts';

export const simplePage = new Hono();
simplePage.use('*', privatePage);
const CSP = PAGE_CSP.replace("form-action 'none'", "form-action 'self'");
const style = html`<style>
  body { font-size: 24px; } h1 { font-size: 36px; } p { color: #2b1a1d; } h2 { font-size: 24px; } .shared li { padding: 12px 0; font-size: 22px; }
  form { margin: 28px 0 0; display: grid; gap: 16px; }
  button { font-family: inherit; font-size: 26px; font-weight: 600; line-height: 1.2; min-height: 76px; border-radius: 20px; border: 2px solid #7b1434; background: #fff; color: #7b1434; padding: 12px 20px; cursor: pointer; }
  button.yes { background: #7b1434; color: #fff; } button:focus-visible { outline: 4px solid #2b1a1d; outline-offset: 3px; }
  .said { background: #e6f3ec; color: #14532d; border-radius: 16px; padding: 16px 20px; }
</style>`;

const userOf = async (token: string): Promise<string | null> =>
  (/^[A-Za-z0-9_-]{43}$/.test(token) ? (await tx(null, (db) => db.query(`SELECT usra.simple_link_user($1) AS id`, [tokenHash(token)]))).rows[0].id : null);
const gone = () => page('Page not available', html`${style}<h1>This page is turned off</h1><p>Ask your family to turn it on again in Usra.</p>`);

type Question = { id: string; purpose: string; discloses: string[]; hash: string; asked_by: string | null; clinic: string; changes: { what: string; was: string; now: string }[] | null };
/** The oldest request about this person that waits for a yes, and how many there are. */
const questions = (userId: string) => asUser(userId, async (db) => {
  const me = (await listPeople(db, userId)).find((p) => p.relation === 'self');
  if (!me) return { me: null, rows: [] as Question[] };
  const rows = (await db.query<Question>(
    `SELECT a.id, a.purpose, a.discloses, encode(a.payload_sha256, 'hex') AS hash, a.payload#>'{agreed,changes}' AS changes, replace(c.name, ' (demo)', '') AS clinic,
            CASE WHEN t.created_by_user_id <> $2 THEN (SELECT p.display_name FROM usra.persons p WHERE p.user_id = t.created_by_user_id LIMIT 1) END AS asked_by
     FROM usra.actions a JOIN usra.tasks t ON t.id = a.task_id JOIN usra.counterparties c ON c.id = a.counterparty_id
     WHERE a.person_id = $1 AND a.state = 'awaiting_approval' AND (a.snoozed_until IS NULL OR a.snoozed_until <= now()) ORDER BY a.created_at`, [me.id, userId])).rows;
  return { me, rows };
});
/** The page speaks to the person: “your name”, not “Mama’s name”. What was approved keeps its own words. */
const toYou = (text: string, name: string) => text.replaceAll(`${name}’s`, 'your').replaceAll(` for ${name}`, ' for you').replace(/^your/, 'Your');
const said: Record<string, string> = { yes: 'Done. Usra is taking care of it.', no: 'Done. Nothing was sent.', later: 'Usra will ask you again tomorrow.', changed: 'This question changed. Please read it again.' };

simplePage.get('/:token', async (c) => {
  const token = c.req.param('token'), userId = await userOf(token);
  c.header('content-security-policy', CSP);
  if (!userId) return c.html(gone(), 404);
  await asAgent(userId, (db) => runDue(db, userId));
  const { me, rows } = await questions(userId), q = rows[0], name = me?.name ?? '', note = said[c.req.query('said') ?? ''];
  const top = html`${style}${note ? html`<p class="said" role="status">${note}</p>` : ''}`;
  if (!q) return c.html(page('Nothing to answer', html`${top}<h1>Nothing to answer, ${me?.name ?? ''}</h1><p>You can close this page. Open it again any time.</p>`));
  const asks = html`<p>${q.asked_by ? `${q.asked_by} asked for this.` : 'You asked for this.'}</p>
    ${q.changes ? html`<h2>What changed</h2><ul class="shared">${q.changes.map((x) => html`<li>${x.what}: ${x.was} before, ${x.now} now</li>`)}</ul>` : ''}`;
  const hidden = html`<input type="hidden" name="id" value="${q.id}"><input type="hidden" name="hash" value="${q.hash}">`;
  if (c.req.query('sure') === q.id) {
    return c.html(page('Are you sure?', html`${top}<h1>Yes to this?</h1><p>${toYou(q.purpose, name)}</p>
      <form method="post" action="${token}">${hidden}<button class="yes" name="answer" value="approve">Yes, go ahead</button><button name="answer" value="back">Go back</button></form>`));
  }
  return c.html(page('A question for you', html`${top}<h1>${toYou(q.purpose, name).replace(/\.$/, '?')}</h1>${asks}
    <h2>${q.clinic} will be told</h2><ul class="shared">${q.discloses.map((d) => html`<li>${toYou(d, name)}</li>`)}</ul>
    <form method="post" action="${token}">${hidden}<button class="yes" name="answer" value="ask">Yes</button><button name="answer" value="decline">No</button><button name="answer" value="later">Ask me tomorrow</button></form>
    ${rows.length > 1 ? html`<p style="margin-top:28px">${rows.length - 1 === 1 ? 'One more question after this.' : `${rows.length - 1} more questions after this.`}</p>` : ''}`));
});

simplePage.post('/:token', async (c) => {
  const token = c.req.param('token'), userId = await userOf(token);
  c.header('content-security-policy', CSP);
  if (!userId) return c.html(gone(), 404);
  const parsed = z.object({ id: z.uuid(), hash: z.string().regex(/^[0-9a-f]{64}$/), answer: z.enum(['ask', 'approve', 'decline', 'later', 'back']) }).safeParse(await c.req.parseBody());
  if (!parsed.success) return c.redirect(token, 303);
  const { id, hash, answer } = parsed.data;
  // Only what this page shows: a request about the person themself, still waiting.
  if (answer === 'back' || !(await questions(userId)).rows.some((q) => q.id === id)) return c.redirect(token, 303);
  if (answer === 'ask') return c.redirect(`${token}?sure=${id}`, 303);
  try {
    await decideAction(userId, id, answer, hash, 'simple page');
  } catch (error) {
    if (error instanceof HTTPException) return c.redirect(`${token}?said=changed`, 303);
    throw error;
  }
  return c.redirect(`${token}?said=${{ approve: 'yes', decline: 'no', later: 'later' }[answer]}`, 303);
});

// ---------- turning it on and off, signed in, for yourself only ----------
export const simpleLinkRoutes = new Hono<AuthEnv>();
simpleLinkRoutes.get('/', async (c) => c.json({
  link: (await asUser(c.get('userId'), (db) => db.query(`SELECT created_at AS "createdAt", expires_at AS "expiresAt" FROM usra.simple_links WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`, [c.get('userId')]))).rows[0] ?? null,
}));
simpleLinkRoutes.post('/', async (c) => {
  const userId = c.get('userId'), token = randomBytes(32).toString('base64url');
  await asUser(userId, async (db) => {
    const me = (await listPeople(db, userId)).find((p) => p.relation === 'self');
    if (!me) throw bad('Add yourself to the family first.');
    await db.query(`UPDATE usra.simple_links SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);   // one at a time
    const row = (await db.query(`INSERT INTO usra.simple_links (user_id, household_id, token_sha256) VALUES ($1, $2, $3) RETURNING id`, [userId, me.householdId, tokenHash(token)])).rows[0];
    await logged(db, { householdId: me.householdId, userId, personId: me.id, action: 'simple.on', type: 'simple_link', id: row.id });
  });
  return c.json({ path: `/a/${token}` }, 201);
});
simpleLinkRoutes.delete('/', async (c) => {
  const userId = c.get('userId');
  await asUser(userId, async (db) => {
    const me = (await listPeople(db, userId)).find((p) => p.relation === 'self');
    const r = (await db.query(`UPDATE usra.simple_links SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`, [userId])).rows[0];
    if (r && me) await logged(db, { householdId: me.householdId, userId, personId: me.id, action: 'simple.off', type: 'simple_link', id: r.id });
  });
  return c.json({ ok: true });
});

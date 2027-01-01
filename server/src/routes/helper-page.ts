// A pass for a driver or nanny: who to take, where, when and what to bring. No sign-in, and no health
// details: the visit's title and notes never reach this page (usra.open_helper_pass leaves them out).
// The time and place are read when it is opened, so a moved visit shows its new time.
import { Hono } from 'hono';
import { html } from 'hono/html';

import { longDate } from '../dates.ts';
import { tx } from '../db.ts';
import { page, PAGE_CSP, privatePage } from './shared-page.ts';
import { tokenHash } from './sharing.ts';
import { localDate, localTime } from './week.ts';

export const helperPage = new Hono();
helperPage.use('*', privatePage);

type Pass = { helper_label: string; person_name: string; place: string | null; starts_at: Date; all_day: boolean; cancelled: boolean; bring: string | null; note: string | null };
const clock = (time: string) => { const [h, m] = time.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };

helperPage.get('/:token', async (c) => {
  const token = c.req.param('token');
  c.header('content-security-policy', PAGE_CSP);
  const p = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? (await tx(null, (db) => db.query<Pass>('SELECT * FROM usra.open_helper_pass($1)', [tokenHash(token)]))).rows[0] : undefined;
  if (!p) {
    return c.html(page('Pass not available', html`<h1>This pass doesn’t work any more</h1>
      <p>The trip may be over, or the family cancelled the pass. Ask them if you’re not sure.</p>`), 404);
  }
  if (p.cancelled) return c.html(page('Trip cancelled', html`<h1>This trip is cancelled</h1><p>You don’t need to take ${p.person_name}. Ask the family if you’re not sure.</p>`));
  return c.html(page(`Trip for ${p.person_name}`, html`<h1>Please take ${p.person_name}</h1>
    <dl>
      <dt>When</dt><dd>${longDate(localDate(p.starts_at, 'Asia/Qatar'))}${p.all_day ? '' : `, ${clock(localTime(p.starts_at, 'Asia/Qatar'))}`}</dd>
      <dt>Where</dt><dd>${p.place ?? 'Ask the family'}</dd>
      ${p.bring ? html`<dt>Bring</dt><dd>${p.bring}</dd>` : ''}
      ${p.note ? html`<dt>From the family</dt><dd>${p.note}</dd>` : ''}
    </dl>
    ${p.place ? html`<a class="go" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.place)}" rel="noreferrer">Find it on the map</a>` : ''}
    <p>For: ${p.helper_label}. If the time changes, this page shows the new one. It stops working after the trip.</p>`));
});

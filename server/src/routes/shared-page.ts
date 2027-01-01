// PR7: what a doctor sees after scanning the QR code. No login and no app: one plain page with the
// chosen documents. The link's secret is checked by usra.open_document_share(), which also logs the
// visit; unknown, expired and cancelled links all look the same.
import { Hono, type MiddlewareHandler } from 'hono';
import { html } from 'hono/html';

import { tx } from '../db.ts';
import { longDate } from '../dates.ts';
import { DOCX, HTML, parsePages } from '../rag/parse.ts';
import { readStored } from '../storage.ts';
import { summarySections, type HealthSummary } from '../summary.ts';
import { tokenHash } from './sharing.ts';
import { localDate, localTime } from './week.ts';

export const sharedPage = new Hono();

type Shared = { person_name: string; inbox_item_id: string; title: string | null; document_date: string | null; content_type: string; object_key: string; expires_at: Date };
const open = async (token: string): Promise<Shared[]> =>
  (/^[A-Za-z0-9_-]{43}$/.test(token) ? (await tx(null, (db) => db.query<Shared>('SELECT * FROM usra.open_document_share($1)', [tokenHash(token)]))).rows : []);

type Summary = { person_name: string; date_of_birth: string | null; expires_at: Date; summary: HealthSummary };
const openSummary = async (token: string): Promise<Summary | null> =>
  (/^[A-Za-z0-9_-]{43}$/.test(token) ? (await tx(null, (db) => db.query<Summary>('SELECT * FROM usra.open_share_summary($1)', [tokenHash(token)]))).rows[0] ?? null : null);

export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const kindName = (type: string) => (type === 'application/pdf' ? 'PDF' : type.startsWith('image/') ? 'Photo' : 'Text');

export const page = (title: string, body: unknown) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title>
<style>
  body { margin: 0; background: #fff; color: #2b1a1d; font: 17px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 640px; margin: 0 auto; padding: 32px 20px 48px; }
  .brand { color: #7a1f35; font: 600 24px Georgia, serif; }
  h1 { font: 600 30px/1.2 Georgia, serif; margin: 20px 0 6px; }
  p { margin: 0 0 12px; color: #5f4a4e; }
  ul { list-style: none; margin: 24px 0; padding: 0; }
  li { border-top: 1px solid #eadfdb; } li:last-child { border-bottom: 1px solid #eadfdb; }
  a { display: block; padding: 16px 4px; color: inherit; text-decoration: none; }
  a:hover, a:focus-visible { background: #f7f2ef; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; margin: 20px 0; }
  .back { padding: 8px 0; color: #7a1f35; font-weight: 600; }
  h2 { font-size: 19px; margin: 28px 0 4px; } .rows li { padding: 12px 4px; } .rows strong { color: inherit; } .rows ul { margin: 8px 0 0; }
  dl { margin: 20px 0; } dt { color: #5f4a4e; font-size: 15px; } dd { margin: 0 0 16px; font-weight: 600; font-size: 20px; white-space: pre-wrap; overflow-wrap: anywhere; } .go { color: #7a1f35; font-weight: 600; padding: 12px 0; text-decoration: underline; }
  strong { display: block; color: #7a1f35; } small { color: #5f4a4e; font-size: 15px; }
</style></head><body><main><div class="brand">Usra</div>${body}</main></body></html>`;

/** For every page opened by a secret link, without a sign-in. */
export const privatePage: MiddlewareHandler = async (c, next) => {
  await next();
  c.header('cache-control', 'private, no-store');
  c.header('referrer-policy', 'no-referrer');       // the link must not leak to another site
  c.header('x-robots-tag', 'noindex');
  c.header('x-content-type-options', 'nosniff');
};
sharedPage.use('*', privatePage);

sharedPage.get('/:token', async (c) => {
  const token = c.req.param('token');
  const summary = await openSummary(token);
  const rows = await open(token);
  c.header('content-security-policy', PAGE_CSP);
  if (!rows.length && !summary) {
    return c.html(page('Link not available', html`<h1>This link doesn’t work any more</h1>
      <p>It may have run out or been cancelled. Ask the person who gave it to you for a new one.</p>`), 404);
  }
  const who = summary?.person_name ?? rows[0].person_name;
  const ends = new Date(summary?.expires_at ?? rows[0].expires_at);
  const title = summary ? `Health summary for ${who}` : `Documents for ${who}`;
  // Relative to this address, so it works with and without the /api in front (Vercel).
  return c.html(page(title, html`<h1>${title}</h1>
    ${summary?.date_of_birth ? html`<p>Born ${longDate(summary.date_of_birth)}</p>` : ''}
    <p>Shared by the family for you to read. The link works until ${longDate(localDate(ends, 'Asia/Qatar'))}, ${localTime(ends, 'Asia/Qatar')} (Qatar time), and they can see that it was opened.</p>
    ${summary ? summarySections(summary.summary).map((s) => html`<section class="rows"><h2>${s.title}</h2>${s.items.length
      ? html`<ul>${s.items.map((i) => html`<li><strong>${i.title}</strong>${i.note ? html`<small>${i.note}</small>` : ''}</li>`)}</ul>` : html`<p>${s.empty}</p>`}</section>`) : ''}
    ${rows.length ? html`${summary ? html`<h2>Documents</h2>` : ''}<ul>${rows.map((r) => html`<li><a href="${token}/${r.inbox_item_id}"><strong>${r.title ?? 'Document'}</strong><small>${[r.document_date ? longDate(r.document_date) : null, kindName(r.content_type)].filter(Boolean).join(' · ')}</small></a></li>`)}</ul>` : ''}
    <p>This is the family’s own collection, not a medical record. ${summary ? 'Results are as they were written, and something may be missing. ' : ''}Please check anything important with the clinic that wrote it.</p>`));
});

sharedPage.get('/:token/:documentId', async (c) => {
  const row = (await open(c.req.param('token'))).find((r) => r.inbox_item_id === c.req.param('documentId'));
  if (!row) return c.text('This link doesn’t work any more.', 404);
  const data = await readStored(row.object_key);
  // Word files and web pages are shown as their words (escaped), so nothing inside them can run here.
  if ([HTML, DOCX, 'text/plain'].includes(row.content_type)) {
    const words = row.content_type === 'text/plain' ? data.toString('utf8') : (await parsePages(row.content_type, data)).map((p) => p.text).join('\n\n');
    c.header('content-security-policy', PAGE_CSP);
    return c.html(page(row.title ?? 'Document', html`<a class="back" href="../${c.req.param('token')}">‹ All documents</a><h1>${row.title ?? 'Document'}</h1><pre>${words}</pre>`));
  }
  return c.body(new Uint8Array(data), 200, { 'content-type': row.content_type, 'content-disposition': 'inline' });
});

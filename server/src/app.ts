import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';

import { authRoutes, requireUser, signOutRoute, type AuthEnv } from './auth.ts';
import { toHttp } from './errors.ts';
import { asUser } from './db.ts';
import { chatRoutes } from './routes/chat.ts';
import { cronRoutes } from './routes/cron.ts';
import { taskRoutes } from './routes/tasks.ts';
import { demoRoutes } from './routes/demo.ts';
import { eventRoutes } from './routes/events.ts';
import { formPage, formRoutes, personFormRoutes } from './routes/forms.ts';
import { inboxRoutes } from './routes/inbox.ts';
import { checkLink, readStored } from './storage.ts';
import { meRoutes } from './routes/me.ts';
import { medicineRoutes } from './routes/medicines.ts';
import { opsRoutes } from './routes/ops.ts';
import { personRoutes } from './routes/person.ts';
import { preventionRoutes } from './routes/prevention.ts';
import { reminderRoutes } from './routes/reminders.ts';
import { sharedPage } from './routes/shared-page.ts';
import { sharingRoutes } from './routes/sharing.ts';
import { helperPage } from './routes/helper-page.ts';
import { simpleLinkRoutes, simplePage } from './routes/simple-page.ts';
import { followUpRoutes, handledRoutes, visitRoutes } from './routes/visits.ts';
import { voiceRoutes } from './routes/voice.ts';
import { weekRoutes } from './routes/week.ts';

export const app = new Hono<AuthEnv>();

app.use('*', cors());
app.get('/health', (c) => c.json({ ok: true }));
app.route('/auth', authRoutes);
app.route('/cron', cronRoutes);
app.route('/a', simplePage);       // one large question at a time, for the person who turned it on
app.route('/f', formPage);         // a filled form, to print: a short signed link
app.route('/h', helperPage);       // a driver's or nanny's pass: the same, with no health details
app.route('/s', sharedPage);       // a doctor's link: no sign-in, the secret is in the address

// A short signed link from GET /inbox/:id, so an image or PDF viewer can show the file.
app.get('/files/:id', async (c) => {
  const id = c.req.param('id');
  const { u, e, s } = c.req.query();
  if (!checkLink(id, u, e, s)) return c.json({ message: 'This link has expired. Open the document again.' }, 403);
  const row = await asUser(u!, async (db) =>
    (await db.query(`SELECT object_key, content_type, file_deleted_at FROM usra.inbox_items WHERE id = $1 AND status <> 'rejected'`, [id])).rows[0]);
  if (!row || row.file_deleted_at) return c.json({ message: 'Not found.' }, 404);
  const data = await readStored(row.object_key);
  return c.body(new Uint8Array(data), 200, {
    'content-type': row.content_type === 'text/plain' ? 'text/plain; charset=utf-8' : row.content_type,
    'cache-control': 'private, max-age=600',
    'x-content-type-options': 'nosniff',
  });
});

const api = new Hono<AuthEnv>();
api.use('*', requireUser);
api.route('/me', meRoutes);
api.route('/week', weekRoutes);
api.route('/people', personRoutes);
api.route('/people', preventionRoutes);
api.route('/events', eventRoutes);
api.route('/events', visitRoutes);
api.route('/inbox', inboxRoutes);
api.route('/inbox', followUpRoutes);
api.route('/chat', chatRoutes);
api.route('/tasks', taskRoutes);
api.route('/demo', demoRoutes);
api.route('/people', sharingRoutes);
api.route('/people', medicineRoutes);
api.route('/people', handledRoutes);
api.route('/people', personFormRoutes);
api.route('/forms', formRoutes);
api.route('/ops', opsRoutes);
api.route('/simple-link', simpleLinkRoutes);
api.route('/reminders', reminderRoutes);
api.route('/voice', voiceRoutes);
api.route('/sign-out', signOutRoute);
app.route('/', api);

app.onError((err, c) => {
  const http = err instanceof HTTPException ? err : toHttp(err);
  if (http) return c.json({ message: http.message }, http.status);
  console.error(err);
  return c.json({ message: 'Something went wrong on our side.' }, 500);
});

// The server as one Vercel function (see scripts/vercel-build.sh). Every request under /api
// reaches it; the app's own paths have no /api prefix, so it is taken off here.
import { getRequestListener } from '@hono/node-server';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { app } from './app.ts';

const listener = getRequestListener(app.fetch);

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url?.startsWith('/api')) req.url = req.url.slice(4) || '/';
  return listener(req, res);
}

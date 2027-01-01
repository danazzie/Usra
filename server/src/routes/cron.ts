// Called by Vercel Cron, never by the app (the schedule is in scripts/vercel-build.sh).
// Anyone can sign in to the live demo as Sara, so being signed in is not enough here: the call must
// carry CRON_SECRET, which Vercel sends. Without that setting, or off Vercel, there is nothing here.
import { createHash, timingSafeEqual } from 'node:crypto';

import { Hono } from 'hono';

import { inCloud, ownerTx } from '../db.ts';
import { refreshDemo } from '../demo-refresh.ts';

export const cronRoutes = new Hono();
const digest = (value: string) => createHash('sha256').update(value).digest();

cronRoutes.get('/demo-refresh', async (c) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !inCloud) return c.json({ message: 'Not found.' }, 404);
  if (!timingSafeEqual(digest(c.req.header('authorization') ?? ''), digest(`Bearer ${secret}`))) return c.json({ message: 'Not allowed.' }, 401);
  return c.json(await ownerTx((db) => refreshDemo(db, { onceADay: true })));
});

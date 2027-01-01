// IN10: tell Usra something by voice, or type it. Speech becomes text the person can correct first;
// then the note goes to the Inbox to be read and checked. Nothing is filed without a person's OK.
import { Hono } from 'hono';
import { z } from 'zod';

import { EMERGENCY_NUMBER, isEmergency } from '../agents/concierge.ts';
import type { AuthEnv } from '../auth.ts';
import { asUser } from '../db.ts';
import { bad } from '../errors.ts';
import { demoNotice } from '../live-chat.ts';
import { canTranscribe, MAX_NOTE, MAX_SECONDS, transcribe, voiceSamples } from '../voice-notes.ts';
import { addDocument, myHousehold } from './inbox.ts';
import { localDate } from './week.ts';

export const voiceRoutes = new Hono<AuthEnv>();

voiceRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const today = localDate(new Date(), await asUser(userId, async (db) => (await myHousehold(db, userId)).timezone));
  return c.json({
    canRecord: canTranscribe(), maxSeconds: MAX_SECONDS, maxCharacters: MAX_NOTE, notice: demoNotice(),
    samples: Object.entries(voiceSamples).map(([id, s]) => ({ id, label: s.label, text: s.text(today) })),
  });
});

voiceRoutes.post('/transcribe', async (c) => {
  const file = (await c.req.parseBody()).file;
  if (!(file instanceof File)) throw bad('There is no recording to listen to.');
  return c.json({ text: await transcribe(c.get('userId'), file) });
});

voiceRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const parsed = z.object({ text: z.string().trim().min(3).max(MAX_NOTE), personId: z.uuid().nullable().default(null) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw bad(`Say or type a few words first, up to ${MAX_NOTE} characters.`);
  const { text, personId } = parsed.data;
  const saved = await addDocument(userId, { data: Buffer.from(text, 'utf8'), type: 'text/plain', name: 'Voice note.txt' }, 'voice', personId);
  const id = 'duplicateOf' in saved ? saved.duplicateOf : saved.id;
  // US4: the words decide, with no model in the way. The note is kept either way.
  return c.json({ id, duplicate: 'duplicateOf' in saved, emergency: isEmergency(text) ? EMERGENCY_NUMBER : null }, 201);
});

// Saves every demo document as a photo, dated today: to look at, or to add by hand as a visitor would.
//   npm --prefix server run demo:photos            into demo-photos/ (not committed)
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../config.ts';
import { localDate } from '../routes/week.ts';
import { demoDocuments } from '../demo-documents.ts';
import { samples } from '../samples.ts';
import { photoOf } from './index.ts';

const out = path.resolve(process.argv[2] ?? path.join(config.root, 'demo-photos')), today = localDate(new Date(), 'Asia/Qatar');
await mkdir(out, { recursive: true });
const all = [...demoDocuments(today).map((d) => ({ key: d.key, text: d.text })), ...Object.entries(samples).map(([key, s]) => ({ key, text: s.text(today) }))];
for (const { key, text } of all) {
  const started = Date.now(), photo = await photoOf(key, text);
  await writeFile(path.join(out, `${key}.jpg`), photo);
  console.log(`${key}.jpg  ${Math.round(photo.length / 1024)} KB  ${Date.now() - started} ms`);
}

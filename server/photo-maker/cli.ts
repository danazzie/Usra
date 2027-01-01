// Makes the demo's document photos again, from their text, into db/seed/photos. Look at them before
// committing. Only those whose text changed, or the ones named:
//   npm --prefix server run demo:photos
//   npm --prefix server run demo:photos -- eyesight renewal
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { demoDocuments } from '../src/demo-documents.ts';
import { photoDir } from '../src/demo-photos.ts';
import { samples } from '../src/samples.ts';
import { photoOf } from './photo.ts';

/** What each saved photo says, as a hash: server/test/photos.test.ts compares it with the text in use. */
const record = path.join(photoDir, 'texts.json'), named = process.argv.slice(2);
const said = JSON.parse(await readFile(record, 'utf8').catch(() => '{}')) as Record<string, string>;
for (const [key, text] of [...demoDocuments.map((d) => [d.key, d.text]), ...Object.entries(samples).map(([id, s]) => [id, s.text])]) {
  const hash = createHash('sha256').update(text).digest('hex');
  if (named.length ? !named.includes(key) : said[key] === hash) continue;
  await writeFile(path.join(photoDir, `${key}.jpg`), await photoOf(key, text));
  said[key] = hash;
  console.log(`made ${key}.jpg`);
}
await writeFile(record, `${JSON.stringify(said, null, 2)}\n`);

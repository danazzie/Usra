// The demo's document photos: made once (server/photo-maker), looked at, and saved in db/seed/photos.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { seedDir } from './seed-files.ts';

export const photoDir = path.join(seedDir, 'photos');
/** Keys: src/demo-documents.ts and src/samples.ts. */
export const demoPhoto = (key: string) => readFile(path.join(photoDir, `${key}.jpg`));

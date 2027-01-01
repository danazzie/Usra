// Adds the demo family's documents to the local database, once. Run by scripts/db.sh setup and reset.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import pg from 'pg';

import { config } from './config.ts';
import { addDemoDocuments, laterDocuments } from './demo-documents.ts';

const client = new pg.Client({ ...config.pg, user: 'postgres' });
await client.connect();
try {
  await client.query('BEGIN');
  for (const [marker, only] of [['seed_documents', undefined], ...laterDocuments] as const) {
    const added = await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [marker]);
    if (!added.rowCount) continue;
    await addDemoDocuments(client, async (objectKey, data) => {
      const file = path.join(config.storageDir, objectKey);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, data);
    }, only);
    console.log(`added the demo documents (${marker})`);
  }
  await client.query('COMMIT');
} finally {
  await client.end(); // without a COMMIT, nothing was changed
}

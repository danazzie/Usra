// Adds the demo family's documents to the local database, once. Run by scripts/db.sh setup and reset.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import pg from 'pg';

import { config } from './config.ts';
import { addDemoDocuments } from './demo-documents.ts';

const client = new pg.Client({ ...config.pg, user: 'postgres' });
await client.connect();
try {
  await client.query('BEGIN');
  const added = await client.query(`INSERT INTO public.schema_migrations (name) VALUES ('seed_documents') ON CONFLICT (name) DO NOTHING`);
  if (added.rowCount) {
    await addDemoDocuments(client, async (objectKey, data) => {
      const file = path.join(config.storageDir, objectKey);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, data);
    });
    console.log('added the demo documents');
  }
  await client.query('COMMIT');
} finally {
  await client.end(); // without a COMMIT, nothing was changed
}

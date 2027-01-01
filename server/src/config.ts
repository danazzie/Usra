import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const config = {
  root,
  port: Number(process.env.PORT ?? 8787),
  /** The local database from scripts/db.sh (Unix socket, no password). */
  pg: { host: process.env.PGHOST ?? path.join(root, '.localdb/sock'), port: Number(process.env.PGPORT ?? 5433), database: process.env.USRA_DB ?? 'usra' },
  /** Uploaded files, under <household id>/... */
  storageDir: process.env.STORAGE_DIR ?? path.join(root, 'server/storage'),
  anthropicKey: process.env.ANTHROPIC_API_KEY || null,
  /** Optional: turns a recorded voice note into text. Without it, notes are typed. */
  openaiKey: process.env.OPENAI_API_KEY || null,
};

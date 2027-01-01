// Reads db/seed/*.sql without psql, for src/migrate.ts and src/demo-refresh.ts.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from './config.ts';

// On Vercel the server is one bundled file with db/seed copied next to it (scripts/vercel-build.sh).
const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), 'db/seed');
export const seedDir = existsSync(bundled) ? bundled : path.join(config.root, 'db/seed');

export const readSeed = (name: string) => readFileSync(path.join(seedDir, `${name}.sql`), 'utf8');

/** psql variables used by the seed files: `\set name 'value'` and `:'name'`. */
export function withoutPsql(sql: string) {
  const vars = new Map<string, string>();
  const body = sql.split('\n').filter((line) => {
    const m = line.match(/^\\set\s+(\w+)\s+'?([^']*)'?\s*$/);
    if (m) { if (m[1] !== 'ON_ERROR_STOP') vars.set(m[1], m[2]); return false; }
    if (/^\s*\\/.test(line)) throw new Error(`psql command not supported here: ${line}`);
    return true;
  }).join('\n');
  return body.replace(/:'(\w+)'/g, (whole, name) => {
    if (!vars.has(name)) throw new Error(`unknown psql variable ${name}`);
    return `'${vars.get(name)!.replace(/'/g, "''")}'`;
  });
}

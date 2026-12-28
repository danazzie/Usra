// Local development only: a session token for the MCP server, as if the person had signed in.
//   npm run mcp:token -- sara@example.com
// The token is printed once; only its hash is stored. It lasts 30 days, or until signed out.
import { createHash, randomBytes } from 'node:crypto';

import pg from 'pg';

import { config } from '../config.ts';

const email = process.argv[2];
if (!email) { console.error('Usage: npm run mcp:token -- <email of a Usra user>'); process.exit(1); }
if (config.pg.host && !/localdb|localhost|127\.0\.0\.1|\/sock/.test(String(config.pg.host))) {
  console.error('Refusing: this only works against the local database.'); process.exit(1);
}
const admin = new pg.Client({ ...config.pg, user: 'postgres' });
await admin.connect();
const user = (await admin.query(`SELECT id FROM usra.users WHERE lower(email) = lower($1)`, [email])).rows[0];
if (!user) { console.error(`No Usra user with that email.`); process.exit(1); }
const token = randomBytes(32).toString('base64url');
await admin.query(`INSERT INTO usra.sessions (token_sha256, user_id) VALUES ($1, $2)`, [createHash('sha256').update(token).digest(), user.id]);
await admin.end();
console.log(token);

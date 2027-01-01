// Refreshes the demo family now, on the database in DATABASE_URL (see src/demo-refresh.ts).
//   DATABASE_URL=… npm --prefix server run demo:refresh
import pg from 'pg';

import { refreshDemo } from './demo-refresh.ts';

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the demo database. On the Mac, use scripts/db.sh reset instead.');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('BEGIN');
  await refreshDemo(client, { onceADay: false });
  await client.query('COMMIT');
  console.log('The demo family starts over, with dates from today.');
} finally {
  await client.end(); // without a COMMIT, nothing was changed
}

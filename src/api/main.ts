import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { openDb } from '../db/index.js';
import { createServer } from './server.js';

/** `npm run api` — serve the dev database created by `npm run seed`. */
const dbPath = process.env.FIELDDESK_DB ?? resolve(process.cwd(), 'data', 'fielddesk.sqlite');
if (!existsSync(dbPath)) {
  console.error(`No database at ${dbPath}. Run "npm run seed" first.`);
  process.exit(1);
}

const port = Number(process.env.PORT ?? 4000);
const db = openDb(dbPath);
const app = createServer(db, { adminToken: process.env.ADMIN_TOKEN });
app.listen(port, () => {
  console.log(`FieldDesk API on http://localhost:${port}  (db: ${dbPath})`);
});

import { buildAllSnapshots } from './snapshots.js';
import { createDb } from './index.js';
import { seed } from './seed.js';
import { resolve } from 'node:path';

/** `npm run seed` — build the dev database and every eval snapshot. */
const devDbPath = resolve(process.cwd(), 'data', 'fielddesk.sqlite');
const db = createDb(devDbPath);
db.transaction(() => seed(db))();
const counts = ['customers', 'properties', 'price_book', 'inventory', 'schedule_slots', 'jobs'].map((t) => {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  return `${t}=${n}`;
});
db.close();
console.log(`seeded ${devDbPath}`);
console.log(`  ${counts.join('  ')}`);

const built = buildAllSnapshots();
console.log(`built ${built.length} snapshots in .snapshots/`);

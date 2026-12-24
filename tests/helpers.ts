import { createDb, type Db } from '../src/db/index.js';
import { seed } from '../src/db/seed.js';
import { createServer } from '../src/api/server.js';
import type { Express } from 'express';
import type { FaultRegistry } from '../src/api/faults.js';

export function freshDb(): Db {
  const db = createDb(':memory:');
  db.transaction(() => seed(db))();
  return db;
}

export function freshServer(): { db: Db; app: Express & { faults: FaultRegistry } } {
  const db = freshDb();
  return { db, app: createServer(db) };
}

/** Headers every write needs. */
export const W = { 'x-task-id': 'test-task', 'x-actor': 'tester' };

export function count(db: Db, table: string, where = '', ...args: unknown[]): number {
  const sql = `SELECT COUNT(*) AS n FROM ${table} ${where ? `WHERE ${where}` : ''}`;
  return (db.prepare(sql).get(...args) as { n: number }).n;
}

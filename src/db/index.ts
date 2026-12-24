import Database from 'better-sqlite3';
import { readFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Db = Database.Database;

const here = dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = resolve(here, 'schema.sql');

/** The whole sandbox pretends it is this day, so slots and dates are deterministic. */
export const TODAY = '2025-03-03'; // a Monday

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

export function applySchema(db: Db): void {
  db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
}

/** Fresh, empty, schema'd database. */
export function createDb(file: string): Db {
  if (file !== ':memory:') {
    for (const suffix of ['', '-wal', '-shm']) {
      const p = file + suffix;
      if (existsSync(p)) rmSync(p);
    }
  }
  const db = openDb(file);
  applySchema(db);
  return db;
}

/**
 * Copy a database file so a task can start from a clean, known state.
 * Checkpointing first folds the WAL back in, so the copy is complete on its own.
 */
export function snapshotTo(db: Db, destFile: string): void {
  db.pragma('wal_checkpoint(TRUNCATE)');
  mkdirSync(dirname(destFile), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const p = destFile + suffix;
    if (existsSync(p)) rmSync(p);
  }
  copyFileSync((db as unknown as { name: string }).name, destFile);
}

export function copySnapshot(srcFile: string, destFile: string): void {
  mkdirSync(dirname(destFile), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const p = destFile + suffix;
    if (existsSync(p)) rmSync(p);
  }
  copyFileSync(srcFile, destFile);
}

export function nowIso(): string {
  return `${TODAY}T09:00:00+05:30`;
}

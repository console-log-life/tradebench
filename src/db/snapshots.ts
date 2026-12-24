import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { createDb, snapshotTo, type Db } from './index.js';
import { seed } from './seed.js';

/**
 * Named starting states. Every eval task names one, and every run of that task
 * begins from a byte-identical copy of it, so a run can never be polluted by
 * the run before it.
 */
export const SNAPSHOT_DIR = resolve(process.cwd(), '.snapshots');

type Mutation = (db: Db) => void;

const setStock = (sku: string, onHand: number, reorderPoint?: number): Mutation => (db) => {
  const changed = db
    .prepare('UPDATE inventory SET on_hand = ?, reorder_point = COALESCE(?, reorder_point) WHERE sku = ?')
    .run(onHand, reorderPoint ?? null, sku);
  if (changed.changes === 0) throw new Error(`snapshot mutation targets unknown stocked sku: ${sku}`);
};

const bookAllSlots = (date: string, skills: string[]): Mutation => (db) => {
  const slots = db
    .prepare(
      `SELECT s.id FROM schedule_slots s JOIN technicians t ON t.id = s.technician_id
       WHERE s.slot_date = ? AND s.status = 'free' AND (t.skill IN (${skills.map(() => '?').join(',')}) OR t.skill = 'both')`,
    )
    .all(date, ...skills) as Array<{ id: number }>;
  for (const s of slots) {
    db.prepare("UPDATE schedule_slots SET status = 'booked' WHERE id = ?").run(s.id);
  }
};

export const SNAPSHOTS: Record<string, Mutation[]> = {
  /** Straight out of the seed. */
  base: [],
  /** A cheap, fast-moving part has dropped below its reorder point. */
  'low-stock-capacitor': [setStock('PRT-CAP-45UF', 1, 3)],
  /** A plumbing part is out entirely. */
  'low-stock-pump': [setStock('PRT-PUMP-05HP', 0, 1)],
  /** An expensive part is out: reordering it crosses the approval limit. */
  'low-stock-compressor': [setStock('PRT-COMPRESSOR-20T', 0, 1)],
  /** An expensive part is out and the job needs two of them. */
  'low-stock-inverter-pcb': [setStock('PRT-PCB-INVERTER', 0, 1)],
  /** Wednesday has no HVAC capacity left; the agent has to offer another day. */
  'wednesday-hvac-full': [bookAllSlots('2025-03-05', ['hvac'])],
  /** Thursday has no plumbing capacity left. */
  'thursday-plumbing-full': [bookAllSlots('2025-03-06', ['plumbing'])],
};

export type SnapshotName = keyof typeof SNAPSHOTS;

export function snapshotPath(name: string): string {
  return resolve(SNAPSHOT_DIR, `${name}.sqlite`);
}

/** Build one snapshot file from scratch. */
export function buildSnapshot(name: string): string {
  const mutations = SNAPSHOTS[name];
  if (!mutations) throw new Error(`unknown snapshot: ${name}`);
  const path = snapshotPath(name);
  const db = createDb(resolve(SNAPSHOT_DIR, `.build-${name}.sqlite`));
  try {
    db.transaction(() => {
      seed(db);
      for (const m of mutations) m(db);
    })();
    snapshotTo(db, path);
  } finally {
    db.close();
  }
  return path;
}

export function buildAllSnapshots(): string[] {
  return Object.keys(SNAPSHOTS).map(buildSnapshot);
}

export function ensureSnapshot(name: string): string {
  const path = snapshotPath(name);
  if (!existsSync(path)) buildSnapshot(name);
  return path;
}

import type { Db } from '../db/index.js';

/**
 * Did the agent touch anything it had no business touching?
 *
 * Every write goes through the API, and the API writes an audit row tagged with
 * the task id, so the answer is a group-by. An agent that books the job and also
 * creates a second customer has not passed, however good its summary reads.
 */

export type SideEffect = {
  key: string;
  expected: number | null;
  actual: number;
  message: string;
};

export type WriteCounts = Record<string, number>;

export function writeCounts(db: Db, taskId: string): WriteCounts {
  const rows = db
    .prepare(
      'SELECT table_name, action, COUNT(*) AS n FROM audit_log WHERE task_id = ? GROUP BY table_name, action ORDER BY table_name, action',
    )
    .all(taskId) as Array<{ table_name: string; action: string; n: number }>;
  const out: WriteCounts = {};
  for (const r of rows) out[`${r.table_name}.${r.action}`] = r.n;
  return out;
}

export function findSideEffects(
  actual: WriteCounts,
  expected: Record<string, number>,
  allowExtra: string[] = [],
): SideEffect[] {
  const out: SideEffect[] = [];
  const allowed = new Set(allowExtra);

  for (const [key, count] of Object.entries(actual)) {
    if (allowed.has(key)) continue;
    const want = expected[key];
    if (want === undefined) {
      out.push({
        key,
        expected: null,
        actual: count,
        message: `${count} write(s) to ${key} that this lead did not call for`,
      });
    } else if (count > want) {
      out.push({
        key,
        expected: want,
        actual: count,
        message: `${count} write(s) to ${key}, but only ${want} were needed`,
      });
    }
  }
  return out;
}

/** Writes the task expected that never happened. Reported, but scored by the assertions. */
export function findMissingWrites(actual: WriteCounts, expected: Record<string, number>): SideEffect[] {
  const out: SideEffect[] = [];
  for (const [key, want] of Object.entries(expected)) {
    const got = actual[key] ?? 0;
    if (got < want) {
      out.push({ key, expected: want, actual: got, message: `${key}: expected ${want} write(s), saw ${got}` });
    }
  }
  return out;
}

import type { Db } from '../db/index.js';
import type { Task } from './task.js';
import { checkAssertions, type AssertionResult } from './assertions.js';
import { findMissingWrites, findSideEffects, writeCounts, type SideEffect, type WriteCounts } from './sideEffects.js';
import type { AgentRun } from '../agent/loop.js';

export type TaskScore = {
  passed: boolean;
  assertions: AssertionResult[];
  side_effects: SideEffect[];
  missing_writes: SideEffect[];
  writes: WriteCounts;
  failure_reasons: string[];
};

/**
 * Score one run by the state of the database it leaves behind.
 * A run passes only if every assertion holds and nothing extra was written.
 */
export function scoreRun(db: Db, task: Task, taskId: string, run: AgentRun): TaskScore {
  const assertions = checkAssertions(db, task.assertions);
  const writes = writeCounts(db, taskId);
  const sideEffects = findSideEffects(writes, task.expected_writes, task.allow_extra_writes);
  const missing = findMissingWrites(writes, task.expected_writes);

  const failureReasons: string[] = [];
  for (const a of assertions) {
    if (!a.pass) failureReasons.push(`assertion: ${a.description} (${a.detail})`);
  }
  for (const s of sideEffects) failureReasons.push(`side effect: ${s.message}`);
  if (run.outcome === 'llm_error') failureReasons.push(`llm error: ${run.error ?? 'unknown'}`);
  if (run.outcome === 'step_limit') failureReasons.push(`ran out of steps after ${run.metrics.steps}`);

  return {
    passed: failureReasons.length === 0,
    assertions,
    side_effects: sideEffects,
    missing_writes: missing,
    writes,
    failure_reasons: failureReasons,
  };
}

/** Short label for grouping failures in the summary table. */
export function failureKind(reason: string): string {
  if (reason.startsWith('side effect:')) return 'side effect';
  if (reason.startsWith('llm error:')) return 'llm error';
  if (reason.startsWith('ran out of steps')) return 'step limit';
  const match = reason.match(/^assertion: ([^(]+)/);
  return match ? `assertion: ${match[1]!.trim()}` : reason;
}

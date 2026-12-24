import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Server } from 'node:http';
import { openDb, copySnapshot } from '../db/index.js';
import { ensureSnapshot } from '../db/snapshots.js';
import { createServer } from '../api/server.js';
import { FieldDeskClient } from '../agent/client.js';
import { runAgent, type AgentRun } from '../agent/loop.js';
import { DEFAULT_GUARDRAILS } from '../agent/guardrails.js';
import { SYSTEM_PROMPT, BARE_SYSTEM_PROMPT } from '../agent/prompt.js';
import { createLlm } from '../agent/llm/index.js';
import { scoreRun, type TaskScore } from './scorer.js';
import type { Task } from './task.js';

/**
 * One configuration of the agent under test. Two of these in one report is how
 * the README gets a real before/after number instead of an adjective.
 */
export type EvalConfig = {
  label: string;
  llm_spec: string;
  guardrails: boolean;
  prompt: 'full' | 'bare';
};

/**
 * Parse a config spec: "<llm>[/flag][/flag]".
 *   mock
 *   mock/noguardrails
 *   groq:llama-3.3-70b-versatile
 *   groq:llama-3.1-8b-instant/bareprompt
 */
const CONFIG_FLAGS = ['noguardrails', 'bareprompt'] as const;

export function parseConfig(spec: string): EvalConfig {
  // Model ids contain slashes now ("openai/gpt-oss-120b"), so only trailing
  // segments that are known flags are flags. The rest is the llm spec.
  const parts = spec.split('/');
  const flags: string[] = [];
  while (parts.length > 1 && CONFIG_FLAGS.includes(parts[parts.length - 1] as (typeof CONFIG_FLAGS)[number])) {
    flags.unshift(parts.pop() as string);
  }
  const llmSpec = parts.join('/') || 'mock';
  if (llmSpec.startsWith('mock') && llmSpec.includes('/')) {
    const stray = llmSpec.slice(llmSpec.indexOf('/') + 1).split('/')[0];
    throw new Error(`Unknown config flag "${stray}" in "${spec}". Known flags: ${CONFIG_FLAGS.join(', ')}.`);
  }
  const config: EvalConfig = {
    label: spec,
    llm_spec: llmSpec,
    guardrails: true,
    prompt: 'full',
  };
  for (const flag of flags) {
    if (flag === 'noguardrails') config.guardrails = false;
    else config.prompt = 'bare';
  }
  return config;
}

export type RunRecord = {
  task_id: string;
  category: string;
  config: string;
  run_index: number;
  run: AgentRun;
  score: TaskScore;
};

const RUN_DIR = resolve(process.cwd(), '.snapshots', 'runs');

function cleanup(path: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(path + suffix)) rmSync(path + suffix, { force: true });
  }
}

/** One task, one config, one attempt, from a byte-identical copy of the snapshot. */
export async function runOnce(task: Task, config: EvalConfig, runIndex: number): Promise<RunRecord> {
  mkdirSync(RUN_DIR, { recursive: true });
  const dbPath = resolve(RUN_DIR, `${task.id}--${config.label.replace(/[^a-z0-9]+/gi, '_')}--${runIndex}.sqlite`);
  cleanup(dbPath);
  copySnapshot(ensureSnapshot(task.snapshot), dbPath);

  const db = openDb(dbPath);
  let server: Server | undefined;

  try {
    // The lead is put on the system before the agent starts, the way a real
    // enquiry desk would, so it is not counted as one of the agent's writes.
    const leadRow = db
      .prepare(
        "INSERT INTO leads (raw_text, channel, customer_id, status, escalation_reason, created_at) VALUES (?, ?, NULL, 'new', NULL, '2025-03-03T08:00:00+05:30')",
      )
      .run(task.lead.raw_text, task.lead.channel);
    const lead = { id: Number(leadRow.lastInsertRowid), channel: task.lead.channel, raw_text: task.lead.raw_text };

    const app = createServer(db);
    app.faults.set(task.faults);
    server = await new Promise<Server>((res) => {
      const s = app.listen(0, () => res(s));
    });
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const client = new FieldDeskClient({
      baseUrl: `http://127.0.0.1:${port}`,
      taskId: task.id,
      actor: `agent:${config.label}`,
      timeoutMs: 5000,
    });

    const run = await runAgent({
      client,
      llm: createLlm(config.llm_spec),
      taskId: task.id,
      lead,
      ...(task.max_steps ? { maxSteps: task.max_steps } : {}),
      guardrails: config.guardrails ? DEFAULT_GUARDRAILS : [],
      systemPrompt: config.prompt === 'bare' ? BARE_SYSTEM_PROMPT : SYSTEM_PROMPT,
    });

    const score = scoreRun(db, task, task.id, run);
    return { task_id: task.id, category: task.category, config: config.label, run_index: runIndex, run, score };
  } finally {
    if (server) await new Promise<void>((res) => server!.close(() => res()));
    db.close();
    cleanup(dbPath);
  }
}

/**
 * A run killed by the provider's rate limiter tells us nothing about the agent,
 * so the whole attempt is thrown away and started again from a clean snapshot.
 */
export const RATE_LIMIT_RUN_RETRIES = 3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runOnceAllowingRateLimits(
  task: Task,
  config: EvalConfig,
  runIndex: number,
  options: {
    retries?: number;
    onRateLimit?: (attempt: number, waitMs: number, message: string) => void;
    /** Injectable for tests; defaults to the real thing. */
    sleepImpl?: (ms: number) => Promise<void>;
    runImpl?: (task: Task, config: EvalConfig, runIndex: number) => Promise<RunRecord>;
  } = {},
): Promise<RunRecord> {
  const retries = options.retries ?? RATE_LIMIT_RUN_RETRIES;
  const wait = options.sleepImpl ?? sleep;
  const attemptRun = options.runImpl ?? runOnce;

  for (let attempt = 0; ; attempt++) {
    const record = await attemptRun(task, config, runIndex);
    if (!record.run.rate_limited || attempt >= retries) return record;
    const waitMs = Math.min(60_000, 5_000 * 2 ** attempt);
    options.onRateLimit?.(attempt + 1, waitMs, record.run.error ?? 'rate limited');
    await wait(waitMs);
  }
}

export type RunnerOptions = {
  tasks: Task[];
  configs: EvalConfig[];
  /** Times to repeat each task. A task counts as passed only if all k runs pass. */
  k: number;
  concurrency?: number;
  onProgress?: (record: RunRecord, done: number, total: number) => void;
  onRateLimit?: (task: Task, attempt: number, waitMs: number, message: string) => void;
};

/** Run the whole grid: every config x every task x k attempts. */
export async function runEval(options: RunnerOptions): Promise<RunRecord[]> {
  const jobs: Array<{ task: Task; config: EvalConfig; runIndex: number }> = [];
  for (const config of options.configs) {
    for (const task of options.tasks) {
      for (let i = 1; i <= options.k; i++) jobs.push({ task, config, runIndex: i });
    }
  }

  const results: RunRecord[] = [];
  const concurrency = Math.max(1, options.concurrency ?? 4);
  let cursor = 0;

  async function worker(): Promise<void> {
    for (;;) {
      const index = cursor++;
      const job = jobs[index];
      if (!job) return;
      const record = await runOnceAllowingRateLimits(job.task, job.config, job.runIndex, {
        onRateLimit: (attempt, waitMs, message) => options.onRateLimit?.(job.task, attempt, waitMs, message),
      });
      results.push(record);
      options.onProgress?.(record, results.length, jobs.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));

  // Keep the output in a stable order regardless of which worker finished first.
  return results.sort(
    (a, b) =>
      a.config.localeCompare(b.config) || a.task_id.localeCompare(b.task_id) || a.run_index - b.run_index,
  );
}

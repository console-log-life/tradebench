import { loadTasks } from './task.js';
import { parseConfig, runEval, type EvalConfig } from './runner.js';
import { buildReport, renderMarkdown, writeReport } from './report.js';
import { buildAllSnapshots } from '../db/snapshots.js';
import { hasGroqKey } from '../agent/llm/index.js';

/**
 * `npm run eval` / `npm run eval:mock`
 *
 *   --llm <spec>          shorthand for a single config, e.g. "mock" or "groq"
 *   --configs a,b         two or more configs in one report, for a before/after
 *   --k <n>               repeats per task (default 3); a task passes only if all k pass
 *   --tasks <substr,...>  only tasks whose id contains one of these
 *   --category <name,...> only tasks in these categories
 *   --concurrency <n>     parallel runs (default 4, use 1 for a rate-limited API)
 *   --quiet               no per-run output
 */

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const k = Number(args.k ?? 3);
  if (!Number.isInteger(k) || k < 1) throw new Error('--k must be a whole number of at least 1');

  const specs = typeof args.configs === 'string'
    ? args.configs.split(',').map((s) => s.trim()).filter(Boolean)
    : [typeof args.llm === 'string' ? args.llm : 'groq'];

  const configs: EvalConfig[] = specs.map(parseConfig);
  for (const c of configs) {
    if (c.llm_spec.startsWith('groq') && !hasGroqKey()) {
      throw new Error(
        `Config "${c.label}" needs GROQ_API_KEY. Copy .env.example to .env and add a key, or run "npm run eval:mock" to use the scripted policy.`,
      );
    }
  }

  let tasks = loadTasks();
  if (typeof args.tasks === 'string') {
    const wanted = args.tasks.split(',').map((s) => s.trim()).filter(Boolean);
    tasks = tasks.filter((t) => wanted.some((w) => t.id.includes(w)));
  }
  if (typeof args.category === 'string') {
    const wanted = args.category.split(',').map((s) => s.trim()).filter(Boolean);
    tasks = tasks.filter((t) => wanted.includes(t.category));
  }
  if (tasks.length === 0) throw new Error('no tasks matched');

  buildAllSnapshots();

  const quiet = args.quiet === true;
  console.log(
    `Running ${tasks.length} task(s) x k=${k} x ${configs.length} config(s) = ${tasks.length * k * configs.length} runs`,
  );
  console.log(`Configs: ${configs.map((c) => c.label).join(', ')}`);
  console.log('');

  const started = Date.now();
  const records = await runEval({
    tasks,
    configs,
    k,
    concurrency: Number(args.concurrency ?? 4),
    onRateLimit: (task, attempt, waitMs, message) => {
      console.log(
        `       rate limited on ${task.id} (attempt ${attempt}); waiting ${Math.round(waitMs / 1000)}s and running it again. ${message}`,
      );
    },
    onProgress: (record, done, total) => {
      if (quiet) return;
      const mark = record.score.passed ? 'pass' : 'FAIL';
      const detail = record.score.passed ? '' : `  <- ${record.score.failure_reasons[0] ?? ''}`;
      console.log(
        `[${String(done).padStart(3)}/${total}] ${mark}  ${record.config}  ${record.task_id} #${record.run_index}  (${record.run.outcome}, ${record.run.metrics.steps} steps)${detail}`,
      );
    },
  });

  const report = buildReport(records, configs, tasks, k);
  const paths = writeReport(report);

  console.log('');
  console.log(renderMarkdown(report));
  console.log(`Wrote ${paths.json}`);
  console.log(`Wrote ${paths.markdown}`);
  console.log(`Finished in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  const allPassed = report.config_summaries.every((c) => c.tasks_pass_k === c.tasks);
  if (args.strict === true && !allPassed) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});

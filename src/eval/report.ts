import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RunRecord, EvalConfig } from './runner.js';
import type { Task } from './task.js';
import { failureKind } from './scorer.js';

/**
 * Turning runs into numbers. Two of them matter more than the rest:
 * pass^k, which only counts a task if every repeat of it passed, and the
 * side-effect count, which catches the agent that got the answer right on the
 * way to breaking something else.
 */

export type TaskSummary = {
  task_id: string;
  category: string;
  config: string;
  runs: number;
  passes: number;
  pass_rate: number;
  /** True only if every one of the k runs passed. */
  pass_k: boolean;
  avg_steps: number;
  avg_tool_calls: number;
  invalid_tool_calls: number;
  guardrail_blocks: number;
  side_effect_runs: number;
  avg_latency_ms: number;
  avg_total_tokens: number;
  tokens_estimated: boolean;
  outcomes: Record<string, number>;
  failure_reasons: string[];
};

export type CategorySummary = {
  category: string;
  tasks: number;
  tasks_pass_k: number;
  pass_k_rate: number;
  run_pass_rate: number;
};

export type ConfigSummary = {
  config: string;
  llm_spec: string;
  guardrails: boolean;
  prompt: string;
  tasks: number;
  tasks_pass_k: number;
  pass_k_rate: number;
  runs: number;
  run_pass_rate: number;
  avg_steps: number;
  avg_tool_calls: number;
  invalid_tool_calls: number;
  guardrail_blocks: number;
  runs_with_side_effects: number;
  /** Runs that still died to the provider's rate limiter after the runner retried them. */
  rate_limited_runs: number;
  avg_latency_ms: number;
  avg_total_tokens: number;
  tokens_estimated: boolean;
  by_category: CategorySummary[];
  top_failures: Array<{ reason: string; count: number }>;
};

export type Report = {
  generated_at: string;
  k: number;
  task_count: number;
  configs: EvalConfig[];
  config_summaries: ConfigSummary[];
  task_summaries: TaskSummary[];
  records: RunRecord[];
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round = (x: number, dp = 1) => Number(x.toFixed(dp));

export function summariseTasks(records: RunRecord[]): TaskSummary[] {
  const groups = new Map<string, RunRecord[]>();
  for (const r of records) {
    const key = `${r.config}::${r.task_id}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }

  return [...groups.values()].map((runs) => {
    const first = runs[0]!;
    const passes = runs.filter((r) => r.score.passed).length;
    const outcomes: Record<string, number> = {};
    for (const r of runs) outcomes[r.run.outcome] = (outcomes[r.run.outcome] ?? 0) + 1;
    const reasons = new Set<string>();
    for (const r of runs) for (const reason of r.score.failure_reasons) reasons.add(reason);

    return {
      task_id: first.task_id,
      category: first.category,
      config: first.config,
      runs: runs.length,
      passes,
      pass_rate: round(passes / runs.length, 3),
      pass_k: passes === runs.length,
      avg_steps: round(mean(runs.map((r) => r.run.metrics.steps))),
      avg_tool_calls: round(mean(runs.map((r) => r.run.metrics.tool_calls))),
      invalid_tool_calls: runs.reduce((a, r) => a + r.run.metrics.invalid_tool_calls, 0),
      guardrail_blocks: runs.reduce((a, r) => a + r.run.metrics.guardrail_blocks, 0),
      side_effect_runs: runs.filter((r) => r.score.side_effects.length > 0).length,
      avg_latency_ms: round(mean(runs.map((r) => r.run.metrics.latency_ms)), 0),
      avg_total_tokens: round(mean(runs.map((r) => r.run.metrics.tokens.total)), 0),
      tokens_estimated: runs.some((r) => r.run.metrics.tokens.estimated),
      outcomes,
      failure_reasons: [...reasons],
    };
  });
}

export function summariseConfigs(records: RunRecord[], configs: EvalConfig[]): ConfigSummary[] {
  const taskSummaries = summariseTasks(records);

  return configs.map((config) => {
    const mine = records.filter((r) => r.config === config.label);
    const myTasks = taskSummaries.filter((t) => t.config === config.label);
    const passK = myTasks.filter((t) => t.pass_k).length;

    const categories = [...new Set(myTasks.map((t) => t.category))].sort();
    const byCategory: CategorySummary[] = categories.map((category) => {
      const inCat = myTasks.filter((t) => t.category === category);
      const runsInCat = mine.filter((r) => r.category === category);
      return {
        category,
        tasks: inCat.length,
        tasks_pass_k: inCat.filter((t) => t.pass_k).length,
        pass_k_rate: round(inCat.filter((t) => t.pass_k).length / Math.max(1, inCat.length), 3),
        run_pass_rate: round(runsInCat.filter((r) => r.score.passed).length / Math.max(1, runsInCat.length), 3),
      };
    });

    const failureCounts = new Map<string, number>();
    for (const r of mine) {
      for (const reason of new Set(r.score.failure_reasons.map(failureKind))) {
        failureCounts.set(reason, (failureCounts.get(reason) ?? 0) + 1);
      }
    }

    return {
      config: config.label,
      llm_spec: config.llm_spec,
      guardrails: config.guardrails,
      prompt: config.prompt,
      tasks: myTasks.length,
      tasks_pass_k: passK,
      pass_k_rate: round(passK / Math.max(1, myTasks.length), 3),
      runs: mine.length,
      run_pass_rate: round(mine.filter((r) => r.score.passed).length / Math.max(1, mine.length), 3),
      avg_steps: round(mean(mine.map((r) => r.run.metrics.steps))),
      avg_tool_calls: round(mean(mine.map((r) => r.run.metrics.tool_calls))),
      invalid_tool_calls: mine.reduce((a, r) => a + r.run.metrics.invalid_tool_calls, 0),
      guardrail_blocks: mine.reduce((a, r) => a + r.run.metrics.guardrail_blocks, 0),
      runs_with_side_effects: mine.filter((r) => r.score.side_effects.length > 0).length,
      rate_limited_runs: mine.filter((r) => r.run.rate_limited).length,
      avg_latency_ms: round(mean(mine.map((r) => r.run.metrics.latency_ms)), 0),
      avg_total_tokens: round(mean(mine.map((r) => r.run.metrics.tokens.total)), 0),
      tokens_estimated: mine.some((r) => r.run.metrics.tokens.estimated),
      by_category: byCategory,
      top_failures: [...failureCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([reason, count]) => ({ reason, count })),
    };
  });
}

export function buildReport(records: RunRecord[], configs: EvalConfig[], tasks: Task[], k: number): Report {
  return {
    generated_at: new Date().toISOString(),
    k,
    task_count: tasks.length,
    configs,
    config_summaries: summariseConfigs(records, configs),
    task_summaries: summariseTasks(records),
    records,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

export function renderMarkdown(report: Report): string {
  const lines: string[] = [];
  const multi = report.config_summaries.length > 1;

  lines.push('# TradeBench eval run');
  lines.push('');
  lines.push(`- Generated: ${report.generated_at}`);
  lines.push(`- Tasks: ${report.task_count}, repeats per task (k): ${report.k}`);
  lines.push(`- Configs: ${report.config_summaries.map((c) => `\`${c.config}\``).join(', ')}`);
  lines.push('');
  lines.push('`pass^k` counts a task only if every one of its k runs passed. A run passes only if');
  lines.push('every assertion about the final database holds **and** nothing extra was written.');
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const c of report.config_summaries) {
    lines.push(
      `| \`${c.config}\` | ${c.tasks_pass_k}/${c.tasks} (${pct(c.pass_k_rate)}) | ${pct(c.run_pass_rate)} | ${c.avg_steps} | ${c.avg_tool_calls} | ${c.invalid_tool_calls} | ${c.guardrail_blocks} | ${c.runs_with_side_effects}/${c.runs} | ${c.avg_latency_ms} ms | ${c.avg_total_tokens}${c.tokens_estimated ? ' (est.)' : ''} |`,
    );
  }
  const stillLimited = report.config_summaries.filter((c) => c.rate_limited_runs > 0);
  for (const c of stillLimited) {
    lines.push(
      `> \`${c.config}\`: ${c.rate_limited_runs} of ${c.runs} runs were still rate limited by the provider after retries. Those are not agent failures.`,
    );
  }
  lines.push('');

  lines.push('## By category');
  lines.push('');
  const categories = [...new Set(report.task_summaries.map((t) => t.category))].sort();
  const header = ['| category | tasks |', ...report.config_summaries.map((c) => ` \`${c.config}\` pass^k |`)].join('');
  lines.push(header);
  lines.push(`| --- | --- |${report.config_summaries.map(() => ' --- |').join('')}`);
  for (const category of categories) {
    const taskCount = report.config_summaries[0]?.by_category.find((b) => b.category === category)?.tasks ?? 0;
    const cells = report.config_summaries.map((c) => {
      const row = c.by_category.find((b) => b.category === category);
      return row ? ` ${row.tasks_pass_k}/${row.tasks} |` : ' - |';
    });
    lines.push(`| ${category} | ${taskCount} |${cells.join('')}`);
  }
  lines.push('');

  lines.push('## Common failures');
  lines.push('');
  for (const c of report.config_summaries) {
    lines.push(`**\`${c.config}\`**`);
    lines.push('');
    if (c.top_failures.length === 0) {
      lines.push('- nothing failed');
    } else {
      for (const f of c.top_failures) lines.push(`- ${f.count} run(s): ${f.reason}`);
    }
    lines.push('');
  }

  lines.push('## Per task');
  lines.push('');
  if (multi) {
    lines.push('| task | category | ' + report.config_summaries.map((c) => `\`${c.config}\``).join(' | ') + ' |');
    lines.push('| --- | --- |' + report.config_summaries.map(() => ' --- |').join(''));
    const taskIds = [...new Set(report.task_summaries.map((t) => t.task_id))].sort();
    for (const id of taskIds) {
      const any = report.task_summaries.find((t) => t.task_id === id)!;
      const cells = report.config_summaries.map((c) => {
        const t = report.task_summaries.find((s) => s.task_id === id && s.config === c.config);
        if (!t) return ' - ';
        return ` ${t.pass_k ? 'pass' : `FAIL ${t.passes}/${t.runs}`} `;
      });
      lines.push(`| ${id} | ${any.category} |${cells.join('|')}|`);
    }
  } else {
    lines.push('| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const t of [...report.task_summaries].sort((a, b) => a.task_id.localeCompare(b.task_id))) {
      const failure = t.failure_reasons[0] ?? '';
      lines.push(
        `| ${t.task_id} | ${t.category} | ${t.pass_k ? 'pass' : 'FAIL'} | ${t.passes}/${t.runs} | ${t.avg_steps} | ${t.guardrail_blocks} | ${failure.replace(/\|/g, '/')} |`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}

export function writeReport(report: Report, dir = resolve(process.cwd(), 'reports')): { json: string; markdown: string } {
  mkdirSync(dir, { recursive: true });
  const stamp = report.generated_at.replace(/[:.]/g, '-');
  const jsonPath = resolve(dir, `${stamp}.json`);
  const mdPath = resolve(dir, `${stamp}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeFileSync(mdPath, renderMarkdown(report), 'utf8');
  return { json: jsonPath, markdown: mdPath };
}

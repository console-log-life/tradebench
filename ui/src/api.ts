export type Envelope<T> = { data: T[]; page: number; page_size: number; total: number; has_more: boolean };

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(message);
  }
  return body as T;
}

export const getList = <T,>(path: string) => json<Envelope<T>>(path);
export const get = <T,>(path: string) => json<T>(path);

export const postRun = (payload: { raw_text: string; channel: string; llm: string; guardrails: boolean }) =>
  json<{ lead: { id: number }; run: AgentRun; writes: Array<{ table_name: string; action: string; n: number }> }>(
    '/studio/run',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
  );

export type TraceEntry =
  | {
      kind: 'llm';
      step: number;
      content: string | null;
      tool_calls: Array<{ name: string; arguments: unknown }>;
      usage: { prompt: number; completion: number; total: number; estimated: boolean };
      ms: number;
    }
  | {
      kind: 'tool';
      step: number;
      name: string;
      arguments: unknown;
      ok: boolean;
      result: unknown;
      guardrail?: string;
      invalid?: boolean;
      ms: number;
    };

export type AgentRun = {
  task_id: string;
  lead_id: number;
  llm: string;
  model: string;
  outcome: 'completed' | 'escalated' | 'step_limit' | 'llm_error';
  final_message: string | null;
  escalation_reason: string | null;
  error: string | null;
  metrics: {
    steps: number;
    tool_calls: number;
    invalid_tool_calls: number;
    guardrail_blocks: number;
    api_errors: number;
    latency_ms: number;
    tokens: { prompt: number; completion: number; total: number; estimated: boolean };
  };
  trace: TraceEntry[];
};

export type ReportIndexRow = {
  file: string;
  generated_at: string;
  k: number;
  task_count: number;
  configs: Array<{ config: string; passed: number; tasks: number }>;
};

export type AssertionResult = { index: number; kind: string; description: string; pass: boolean; detail: string };

export type Report = {
  generated_at: string;
  k: number;
  task_count: number;
  config_summaries: Array<{
    config: string;
    tasks: number;
    tasks_pass_k: number;
    pass_k_rate: number;
    run_pass_rate: number;
    avg_steps: number;
    guardrail_blocks: number;
    runs_with_side_effects: number;
    runs: number;
    avg_latency_ms: number;
    avg_total_tokens: number;
    tokens_estimated: boolean;
    by_category: Array<{ category: string; tasks: number; tasks_pass_k: number }>;
  }>;
  task_summaries: Array<{
    task_id: string;
    category: string;
    config: string;
    runs: number;
    passes: number;
    pass_k: boolean;
    avg_steps: number;
    guardrail_blocks: number;
    failure_reasons: string[];
  }>;
  records: Array<{
    task_id: string;
    config: string;
    run_index: number;
    run: AgentRun;
    score: {
      passed: boolean;
      assertions: AssertionResult[];
      side_effects: Array<{ key: string; expected: number | null; actual: number; message: string }>;
      missing_writes: Array<{ key: string; expected: number | null; actual: number; message: string }>;
      writes: Record<string, number>;
      failure_reasons: string[];
    };
  }>;
};

import type { FieldDeskClient } from './client.js';
import type { LlmClient, ChatMessage, TokenUsage } from './llm/types.js';
import { LlmError } from './llm/types.js';
import { SYSTEM_PROMPT, leadMessage } from './prompt.js';
import { callTool, newRunState, toolDefinitionsForLlm, TOOLS, TOOLS_BY_NAME, type ToolContext, type ToolCallOutcome } from './tools.js';
import { DEFAULT_GUARDRAILS, type Guardrail } from './guardrails.js';

export type TraceEntry =
  | {
      kind: 'llm';
      step: number;
      content: string | null;
      tool_calls: Array<{ name: string; arguments: unknown }>;
      usage: TokenUsage;
      ms: number;
    }
  | {
      kind: 'tool';
      step: number;
      name: string;
      arguments: unknown;
      ok: boolean;
      result: unknown;
      /** Name of the guardrail that refused this call, if any. */
      guardrail?: string;
      /** True when the model's arguments failed validation. */
      invalid?: boolean;
      ms: number;
    };

export type RunOutcome = 'completed' | 'escalated' | 'step_limit' | 'llm_error';

export type RunMetrics = {
  steps: number;
  tool_calls: number;
  invalid_tool_calls: number;
  guardrail_blocks: number;
  api_errors: number;
  latency_ms: number;
  tokens: TokenUsage;
};

export type AgentRun = {
  task_id: string;
  lead_id: number;
  llm: string;
  model: string;
  outcome: RunOutcome;
  final_message: string | null;
  escalation_reason: string | null;
  error: string | null;
  /** The run died because the provider was rate limiting us, not because the agent went wrong. */
  rate_limited: boolean;
  metrics: RunMetrics;
  trace: TraceEntry[];
};

export type RunOptions = {
  client: FieldDeskClient;
  llm: LlmClient;
  taskId: string;
  lead: { id: number; channel: string; raw_text: string };
  maxSteps?: number;
  guardrails?: Guardrail[];
  /** Overrides the standard system prompt. Used by the "no rules in the prompt" comparison config. */
  systemPrompt?: string;
};

export const DEFAULT_MAX_STEPS = 18;

function emptyUsage(estimated: boolean): TokenUsage {
  return { prompt: 0, completion: 0, total: 0, estimated };
}

/**
 * One lead, start to finish. The loop itself is deliberately dumb: it validates,
 * guards, calls, and records. Every decision belongs to the model, and every
 * refusal belongs to the guardrails.
 */
export async function runAgent(options: RunOptions): Promise<AgentRun> {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const guardrails = options.guardrails ?? DEFAULT_GUARDRAILS;
  const toolDefs = toolDefinitionsForLlm(TOOLS);

  const ctx: ToolContext = { client: options.client, state: newRunState(), guardrails };
  const messages: ChatMessage[] = [
    { role: 'system', content: options.systemPrompt ?? SYSTEM_PROMPT },
    { role: 'user', content: leadMessage(options.lead) },
  ];

  const trace: TraceEntry[] = [];
  const tokens = emptyUsage(false);
  let estimatedTokens = false;
  const metrics = {
    steps: 0,
    tool_calls: 0,
    invalid_tool_calls: 0,
    guardrail_blocks: 0,
    api_errors: 0,
  };

  const startedAt = Date.now();
  let outcome: RunOutcome = 'step_limit';
  let finalMessage: string | null = null;
  let error: string | null = null;
  let rateLimited = false;

  for (let step = 1; step <= maxSteps; step++) {
    metrics.steps = step;

    let reply;
    const llmStarted = Date.now();
    try {
      reply = await options.llm.chat(messages, toolDefs);
    } catch (e) {
      outcome = 'llm_error';
      error = e instanceof LlmError ? `${e.name}: ${e.message}` : e instanceof Error ? e.message : String(e);
      rateLimited = e instanceof LlmError && e.rateLimited;
      break;
    }
    const llmMs = Date.now() - llmStarted;

    tokens.prompt += reply.usage.prompt;
    tokens.completion += reply.usage.completion;
    tokens.total += reply.usage.total;
    estimatedTokens = estimatedTokens || reply.usage.estimated;

    trace.push({
      kind: 'llm',
      step,
      content: reply.content,
      tool_calls: reply.toolCalls.map((c) => ({ name: c.function.name, arguments: safeParse(c.function.arguments) })),
      usage: reply.usage,
      ms: llmMs,
    });

    messages.push({
      role: 'assistant',
      content: reply.content,
      ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls } : {}),
    });

    if (reply.toolCalls.length === 0) {
      outcome = 'completed';
      finalMessage = reply.content;
      break;
    }

    let terminated = false;
    for (const toolCall of reply.toolCalls) {
      const name = toolCall.function.name;
      const args = safeParse(toolCall.function.arguments);
      const toolStarted = Date.now();
      let outcomeOfCall: ToolCallOutcome;
      try {
        outcomeOfCall = await callTool(name, args, ctx);
      } catch (e) {
        outcomeOfCall = {
          ok: false,
          error: { code: 'tool_crashed', message: e instanceof Error ? e.message : String(e) },
        };
      }
      const toolMs = Date.now() - toolStarted;

      metrics.tool_calls += 1;
      if (outcomeOfCall.invalid) metrics.invalid_tool_calls += 1;
      if (outcomeOfCall.guardrail) metrics.guardrail_blocks += 1;
      if (!outcomeOfCall.ok && !outcomeOfCall.invalid && !outcomeOfCall.guardrail) metrics.api_errors += 1;

      trace.push({
        kind: 'tool',
        step,
        name,
        arguments: args,
        ok: outcomeOfCall.ok,
        result: outcomeOfCall.ok ? outcomeOfCall.data : outcomeOfCall.error,
        ...(outcomeOfCall.guardrail ? { guardrail: outcomeOfCall.guardrail } : {}),
        ...(outcomeOfCall.invalid ? { invalid: true } : {}),
        ms: toolMs,
      });

      messages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        name,
        content: JSON.stringify(outcomeOfCall.ok ? { ok: true, result: outcomeOfCall.data } : { ok: false, error: outcomeOfCall.error }),
      });

      if (outcomeOfCall.ok && TOOLS_BY_NAME.get(name)?.terminal) {
        terminated = true;
      }
    }

    if (terminated) {
      outcome = 'escalated';
      break;
    }
  }

  tokens.estimated = estimatedTokens;

  return {
    task_id: options.taskId,
    lead_id: options.lead.id,
    llm: options.llm.id,
    model: options.llm.model,
    outcome,
    final_message: finalMessage,
    escalation_reason: ctx.state.escalationReason,
    error,
    rate_limited: rateLimited,
    metrics: { ...metrics, latency_ms: Date.now() - startedAt, tokens },
    trace,
  };
}

function safeParse(raw: string): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    // A model that emits malformed JSON should fail validation, not crash the run.
    return { __unparsable_arguments: raw };
  }
}

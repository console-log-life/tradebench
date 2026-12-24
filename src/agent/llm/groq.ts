import { LlmError, type ChatMessage, type LlmClient, type LlmReply, type LlmToolCall, type LlmToolDefinition } from './types.js';

/**
 * Groq's OpenAI-compatible chat completions endpoint.
 * The key is read from the environment and never logged.
 *
 * The free tier rate-limits hard, so a 429 is treated as "wait and ask again",
 * not as a failure of the agent. Groq tells us how long to wait; we listen to it
 * rather than guessing, because guessing short just burns the next request too.
 */

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export type GroqOptions = {
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  /** Per-request deadline. */
  timeoutMs?: number;
  /** Attempts after the first, for 429s and 5xxs. */
  maxRetries?: number;
  /** First backoff step; doubles per attempt. */
  baseDelayMs?: number;
  /** Ceiling on any single wait, however long the provider asks for. */
  maxDelayMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
};

type GroqResponse = {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | null; tool_calls?: LlmToolCall[] };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string; type?: string };
};

/** Groq writes its reset windows as "1.5s", "２m30s", "900ms". Returns milliseconds. */
export function parseDuration(value: string): number | undefined {
  const text = value.trim().toLowerCase();
  if (!text) return undefined;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text) * 1000;

  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/g)];
  if (matches.length === 0) return undefined;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let total = 0;
  for (const m of matches) total += Number(m[1]) * unit[m[2] as keyof typeof unit];
  return total;
}

/**
 * How long the provider wants us to wait, in milliseconds.
 * `retry-after` wins (seconds or an HTTP date), then Groq's own reset headers.
 */
export function parseRetryAfter(headers: Headers, now: number = Date.now()): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter.trim());
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }

  const resets = ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']
    .map((name) => headers.get(name))
    .filter((v): v is string => Boolean(v))
    .map(parseDuration)
    .filter((v): v is number => v !== undefined);
  if (resets.length > 0) return Math.max(...resets);

  return undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GroqLlm implements LlmClient {
  readonly id: string;
  readonly model: string;

  constructor(private readonly options: GroqOptions) {
    if (!options.apiKey) throw new LlmError('GROQ_API_KEY is not set');
    this.model = options.model;
    this.id = `groq:${options.model}`;
  }

  /** Backoff for one attempt: what the provider asked for, else exponential with jitter. */
  private backoffMs(headers: Headers | undefined, attempt: number): number {
    const base = this.options.baseDelayMs ?? 1000;
    const cap = this.options.maxDelayMs ?? 60_000;
    const asked = headers ? parseRetryAfter(headers) : undefined;
    if (asked !== undefined) {
      // A small cushion: waiting exactly until the reset instant often races it.
      return Math.min(cap, asked + 250);
    }
    const exponential = base * 2 ** attempt;
    const jitter = Math.floor(exponential * 0.25 * Math.random());
    return Math.min(cap, exponential + jitter);
  }

  async chat(messages: ChatMessage[], tools: LlmToolDefinition[]): Promise<LlmReply> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const wait = this.options.sleepImpl ?? sleep;
    const body = {
      model: this.model,
      messages,
      tools,
      tool_choice: 'auto',
      temperature: this.options.temperature ?? 0,
      max_tokens: this.options.maxTokens ?? 1024,
      parallel_tool_calls: false,
    };

    const maxRetries = this.options.maxRetries ?? 4;
    let lastError = '';
    let lastStatus: number | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 60_000);
      try {
        const res = await doFetch(ENDPOINT, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify(body),
        });

        const text = await res.text();
        let parsed: GroqResponse;
        try {
          parsed = JSON.parse(text) as GroqResponse;
        } catch {
          if (res.status >= 500 && attempt < maxRetries) {
            lastError = `HTTP ${res.status}, body was not JSON`;
            lastStatus = res.status;
            await wait(this.backoffMs(res.headers, attempt));
            continue;
          }
          throw new LlmError(`Groq returned something that is not JSON (HTTP ${res.status})`, res.status);
        }

        if (!res.ok) {
          const message = parsed.error?.message ?? `HTTP ${res.status}`;
          const retryable = res.status === 429 || res.status >= 500;
          if (retryable && attempt < maxRetries) {
            lastError = message;
            lastStatus = res.status;
            await wait(this.backoffMs(res.headers, attempt));
            continue;
          }
          throw new LlmError(
            res.status === 429
              ? `Groq rate limit, still refused after ${attempt + 1} attempt(s): ${message}`
              : `Groq refused the request: ${message}`,
            res.status,
            res.status === 429,
          );
        }

        const choice = parsed.choices?.[0];
        if (!choice?.message) throw new LlmError('Groq returned no message');

        return {
          content: choice.message.content ?? null,
          toolCalls: (choice.message.tool_calls ?? []).map((c) => ({
            id: c.id,
            type: 'function' as const,
            function: { name: c.function.name, arguments: c.function.arguments ?? '{}' },
          })),
          usage: {
            prompt: parsed.usage?.prompt_tokens ?? 0,
            completion: parsed.usage?.completion_tokens ?? 0,
            total: parsed.usage?.total_tokens ?? 0,
            estimated: false,
          },
          ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}),
        };
      } catch (e) {
        if (e instanceof LlmError) throw e;
        const aborted = e instanceof Error && e.name === 'AbortError';
        lastError = aborted ? 'request timed out' : e instanceof Error ? e.message : String(e);
        if (attempt < maxRetries) {
          await wait(this.backoffMs(undefined, attempt));
          continue;
        }
        throw new LlmError(`Could not reach Groq: ${lastError}`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new LlmError(
      `Groq failed after ${maxRetries + 1} attempts: ${lastError}`,
      lastStatus,
      lastStatus === 429,
    );
  }
}

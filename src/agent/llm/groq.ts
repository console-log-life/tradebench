import { LlmError, type ChatMessage, type LlmClient, type LlmReply, type LlmToolCall, type LlmToolDefinition } from './types.js';

/**
 * Groq's OpenAI-compatible chat completions endpoint.
 * The key is read from the environment and never logged.
 */

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export type GroqOptions = {
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  /** Per-request deadline. */
  timeoutMs?: number;
  /** Retries for 429s and 5xxs, which Groq hands out under load. */
  maxRetries?: number;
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

export class GroqLlm implements LlmClient {
  readonly id: string;
  readonly model: string;

  constructor(private readonly options: GroqOptions) {
    if (!options.apiKey) throw new LlmError('GROQ_API_KEY is not set');
    this.model = options.model;
    this.id = `groq:${options.model}`;
  }

  async chat(messages: ChatMessage[], tools: LlmToolDefinition[]): Promise<LlmReply> {
    const body = {
      model: this.model,
      messages,
      tools,
      tool_choice: 'auto',
      temperature: this.options.temperature ?? 0,
      max_tokens: this.options.maxTokens ?? 1024,
      parallel_tool_calls: false,
    };

    const maxRetries = this.options.maxRetries ?? 2;
    let lastError = '';

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 60_000);
      try {
        const res = await fetch(ENDPOINT, {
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
          throw new LlmError(`Groq returned something that is not JSON (HTTP ${res.status})`, res.status);
        }

        if (!res.ok) {
          const message = parsed.error?.message ?? `HTTP ${res.status}`;
          if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
            lastError = message;
            await sleep(600 * 2 ** attempt);
            continue;
          }
          throw new LlmError(`Groq refused the request: ${message}`, res.status);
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
          await sleep(600 * 2 ** attempt);
          continue;
        }
        throw new LlmError(`Could not reach Groq: ${lastError}`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new LlmError(`Groq failed after ${maxRetries + 1} attempts: ${lastError}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

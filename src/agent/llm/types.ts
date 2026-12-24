/** The slice of the OpenAI-compatible chat API that this agent actually uses. */

export type LlmToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };

export type LlmToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: unknown };
};

export type TokenUsage = {
  prompt: number;
  completion: number;
  total: number;
  /** True when the numbers are a character-count approximation rather than a real tokeniser count. */
  estimated: boolean;
};

export type LlmReply = {
  content: string | null;
  toolCalls: LlmToolCall[];
  usage: TokenUsage;
  /** Why the model stopped, as the provider reported it. */
  finishReason?: string;
};

export interface LlmClient {
  /** Short id used in reports, e.g. "mock" or "groq:llama-3.3-70b-versatile". */
  readonly id: string;
  readonly model: string;
  chat(messages: ChatMessage[], tools: LlmToolDefinition[]): Promise<LlmReply>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** True when the provider turned us away for rate limiting rather than for anything we did. */
    readonly rateLimited = false,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

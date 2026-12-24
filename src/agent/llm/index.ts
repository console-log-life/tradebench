import type { LlmClient } from './types.js';
import { MockLlm } from './mock.js';
import { GroqLlm } from './groq.js';
import { loadEnv } from '../../util/env.js';

export * from './types.js';
export { MockLlm } from './mock.js';
export { GroqLlm } from './groq.js';

export const DEFAULT_MODEL = 'llama-3.3-70b-versatile';

/**
 * Build an LLM client from a short spec:
 *   "mock"            the deterministic scripted policy
 *   "mock:no-rules"   the same policy with the office rules switched off
 *   "groq"            Groq, using TRADEBENCH_MODEL
 *   "groq:<model>"    Groq, using that model id
 */
export function createLlm(spec: string): LlmClient {
  loadEnv();
  const [kind, ...rest] = spec.split(':');
  const detail = rest.join(':');

  if (kind === 'mock') {
    return new MockLlm(detail === 'no-rules' ? { followsRules: false } : {});
  }
  if (kind === 'groq') {
    const apiKey = process.env.GROQ_API_KEY ?? '';
    const model = detail || process.env.TRADEBENCH_MODEL || DEFAULT_MODEL;
    return new GroqLlm({ apiKey, model });
  }
  throw new Error(`Unknown LLM spec "${spec}". Use "mock", "mock:no-rules", "groq" or "groq:<model>".`);
}

export function hasGroqKey(): boolean {
  loadEnv();
  return Boolean(process.env.GROQ_API_KEY);
}

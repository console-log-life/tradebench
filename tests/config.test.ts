import { describe, it, expect } from 'vitest';
import { parseConfig } from '../src/eval/runner.js';

describe('config specs', () => {
  it('reads a bare llm name', () => {
    expect(parseConfig('mock')).toEqual({ label: 'mock', llm_spec: 'mock', guardrails: true, prompt: 'full' });
  });

  it('does not mistake a slash in a model id for a flag', () => {
    const config = parseConfig('groq:openai/gpt-oss-120b');
    expect(config.llm_spec).toBe('groq:openai/gpt-oss-120b');
    expect(config.guardrails).toBe(true);
    expect(config.prompt).toBe('full');
  });

  it('still reads flags after a slashed model id', () => {
    const config = parseConfig('groq:openai/gpt-oss-120b/noguardrails');
    expect(config.llm_spec).toBe('groq:openai/gpt-oss-120b');
    expect(config.guardrails).toBe(false);
    expect(config.label).toBe('groq:openai/gpt-oss-120b/noguardrails');
  });

  it('reads both flags at once', () => {
    const config = parseConfig('groq:openai/gpt-oss-120b/noguardrails/bareprompt');
    expect(config.llm_spec).toBe('groq:openai/gpt-oss-120b');
    expect(config.guardrails).toBe(false);
    expect(config.prompt).toBe('bare');
  });

  it('reads flags on a mock config', () => {
    const config = parseConfig('mock:no-rules/noguardrails');
    expect(config.llm_spec).toBe('mock:no-rules');
    expect(config.guardrails).toBe(false);
  });

  it('rejects a mistyped flag on a mock config', () => {
    expect(() => parseConfig('mock/noguardrail')).toThrow(/Unknown config flag "noguardrail"/);
  });
});

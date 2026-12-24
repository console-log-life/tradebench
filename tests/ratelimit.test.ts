import { describe, it, expect } from 'vitest';
import { GroqLlm, parseDuration, parseRetryAfter } from '../src/agent/llm/groq.js';
import { LlmError, type ChatMessage } from '../src/agent/llm/types.js';
import { runOnceAllowingRateLimits, type EvalConfig, type RunRecord } from '../src/eval/runner.js';
import { taskSchema } from '../src/eval/task.js';

const MESSAGES: ChatMessage[] = [{ role: 'user', content: 'work this lead' }];

function okBody() {
  return JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: 'done', tool_calls: [] } }],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  });
}

function limitBody() {
  return JSON.stringify({ error: { message: 'Rate limit reached for model', type: 'rate_limit_exceeded' } });
}

/** A fetch stub that replays a fixed list of responses and records the calls. */
function stubFetch(responses: Array<{ status: number; body: string; headers?: Record<string, string> }>) {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    const index = Math.min(calls.length, responses.length - 1);
    calls.push(String(url));
    const spec = responses[index]!;
    return new Response(spec.body, { status: spec.status, headers: spec.headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function recordingSleep() {
  const waits: number[] = [];
  return { waits, impl: async (ms: number) => void waits.push(ms) };
}

describe('parseDuration', () => {
  it('reads the formats Groq uses for its reset windows', () => {
    expect(parseDuration('1.5s')).toBe(1500);
    expect(parseDuration('900ms')).toBe(900);
    expect(parseDuration('2m30s')).toBe(150_000);
    expect(parseDuration('1h')).toBe(3_600_000);
    expect(parseDuration('30')).toBe(30_000);
  });

  it('returns nothing for anything it cannot read', () => {
    expect(parseDuration('')).toBeUndefined();
    expect(parseDuration('soon')).toBeUndefined();
  });
});

describe('parseRetryAfter', () => {
  it('reads retry-after in seconds', () => {
    expect(parseRetryAfter(new Headers({ 'retry-after': '2' }))).toBe(2000);
  });

  it('reads retry-after as an HTTP date', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const later = new Date(now + 5000).toUTCString();
    const ms = parseRetryAfter(new Headers({ 'retry-after': later }), now);
    expect(ms).toBeGreaterThanOrEqual(4000);
    expect(ms).toBeLessThanOrEqual(5000);
  });

  it('never returns a negative wait for a date already past', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const earlier = new Date(now - 10_000).toUTCString();
    expect(parseRetryAfter(new Headers({ 'retry-after': earlier }), now)).toBe(0);
  });

  it("falls back to Groq's own reset headers, taking the longer one", () => {
    const headers = new Headers({
      'x-ratelimit-reset-requests': '3s',
      'x-ratelimit-reset-tokens': '7.5s',
    });
    expect(parseRetryAfter(headers)).toBe(7500);
  });

  it('prefers retry-after over the reset headers', () => {
    const headers = new Headers({ 'retry-after': '1', 'x-ratelimit-reset-tokens': '30s' });
    expect(parseRetryAfter(headers)).toBe(1000);
  });

  it('returns nothing when the response says nothing', () => {
    expect(parseRetryAfter(new Headers())).toBeUndefined();
  });
});

describe('GroqLlm backoff', () => {
  it('waits as long as the 429 asked for, then succeeds', async () => {
    const fetchStub = stubFetch([
      { status: 429, body: limitBody(), headers: { 'retry-after': '2' } },
      { status: 200, body: okBody() },
    ]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    const reply = await llm.chat(MESSAGES, []);
    expect(reply.content).toBe('done');
    expect(fetchStub.calls).toHaveLength(2);
    // The asked-for 2s plus a small cushion, so we do not race the reset instant.
    expect(sleeper.waits).toEqual([2250]);
  });

  it('uses the reset header when there is no retry-after', async () => {
    const fetchStub = stubFetch([
      { status: 429, body: limitBody(), headers: { 'x-ratelimit-reset-requests': '4s' } },
      { status: 200, body: okBody() },
    ]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    await llm.chat(MESSAGES, []);
    expect(sleeper.waits).toEqual([4250]);
  });

  it('backs off exponentially when the response gives no guidance', async () => {
    const fetchStub = stubFetch([
      { status: 429, body: limitBody() },
      { status: 429, body: limitBody() },
      { status: 429, body: limitBody() },
      { status: 200, body: okBody() },
    ]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      baseDelayMs: 1000,
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    await llm.chat(MESSAGES, []);
    expect(sleeper.waits).toHaveLength(3);
    // 1s, 2s, 4s, each plus up to 25% jitter.
    expect(sleeper.waits[0]!).toBeGreaterThanOrEqual(1000);
    expect(sleeper.waits[0]!).toBeLessThan(1250);
    expect(sleeper.waits[1]!).toBeGreaterThanOrEqual(2000);
    expect(sleeper.waits[1]!).toBeLessThan(2500);
    expect(sleeper.waits[2]!).toBeGreaterThanOrEqual(4000);
    expect(sleeper.waits[2]!).toBeLessThan(5000);
  });

  it('never waits longer than the ceiling, however long the provider asks', async () => {
    const fetchStub = stubFetch([
      { status: 429, body: limitBody(), headers: { 'retry-after': '3600' } },
      { status: 200, body: okBody() },
    ]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      maxDelayMs: 30_000,
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    await llm.chat(MESSAGES, []);
    expect(sleeper.waits).toEqual([30_000]);
  });

  it('gives up after the retry budget and says it was rate limited', async () => {
    const fetchStub = stubFetch([{ status: 429, body: limitBody(), headers: { 'retry-after': '1' } }]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      maxRetries: 2,
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    await expect(llm.chat(MESSAGES, [])).rejects.toMatchObject({ name: 'LlmError', status: 429, rateLimited: true });
    expect(fetchStub.calls).toHaveLength(3); // the first attempt plus two retries
    expect(sleeper.waits).toHaveLength(2);
  });

  it('retries a 500 as well', async () => {
    const fetchStub = stubFetch([
      { status: 500, body: JSON.stringify({ error: { message: 'upstream' } }) },
      { status: 200, body: okBody() },
    ]);
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      fetchImpl: fetchStub.impl,
      sleepImpl: recordingSleep().impl,
    });
    const reply = await llm.chat(MESSAGES, []);
    expect(reply.content).toBe('done');
    expect(fetchStub.calls).toHaveLength(2);
  });

  it('does not retry a bad key, and does not call it a rate limit', async () => {
    const fetchStub = stubFetch([
      { status: 401, body: JSON.stringify({ error: { message: 'Invalid API Key' } }) },
    ]);
    const sleeper = recordingSleep();
    const llm = new GroqLlm({
      apiKey: 'test-key-not-real',
      model: 'test-model',
      fetchImpl: fetchStub.impl,
      sleepImpl: sleeper.impl,
    });

    await expect(llm.chat(MESSAGES, [])).rejects.toMatchObject({ status: 401, rateLimited: false });
    expect(fetchStub.calls).toHaveLength(1);
    expect(sleeper.waits).toHaveLength(0);
  });

  it('refuses to be constructed without a key', () => {
    expect(() => new GroqLlm({ apiKey: '', model: 'test-model' })).toThrow(LlmError);
  });
});

describe('the runner treats a rate limit as a retry, not an agent failure', () => {
  const task = taskSchema.parse({
    id: 'rate-limit-fixture',
    category: 'happy_path',
    description: 'a fixture task for the rate limit retry test',
    snapshot: 'base',
    lead: { channel: 'phone', raw_text: 'AC not cooling, please come' },
    assertions: [{ kind: 'row_count', table: 'customers', equals: 41 }],
  });
  const config: EvalConfig = { label: 'groq', llm_spec: 'groq', guardrails: true, prompt: 'full' };

  const record = (overrides: { rate_limited: boolean; passed: boolean }): RunRecord =>
    ({
      task_id: task.id,
      category: task.category,
      config: config.label,
      run_index: 1,
      run: {
        task_id: task.id,
        lead_id: 1,
        llm: 'groq',
        model: 'test-model',
        outcome: overrides.rate_limited ? 'llm_error' : 'completed',
        final_message: null,
        escalation_reason: null,
        error: overrides.rate_limited ? 'LlmError: Groq rate limit' : null,
        rate_limited: overrides.rate_limited,
        metrics: {
          steps: 1,
          tool_calls: 0,
          invalid_tool_calls: 0,
          guardrail_blocks: 0,
          api_errors: 0,
          reminders: 0,
          latency_ms: 1,
          tokens: { prompt: 0, completion: 0, total: 0, estimated: false },
        },
        trace: [],
      },
      score: {
        passed: overrides.passed,
        assertions: [],
        side_effects: [],
        missing_writes: [],
        writes: {},
        failure_reasons: overrides.passed ? [] : ['llm error: Groq rate limit'],
      },
    }) satisfies RunRecord;

  it('runs the task again from a clean snapshot and keeps the good run', async () => {
    const outcomes = [
      record({ rate_limited: true, passed: false }),
      record({ rate_limited: true, passed: false }),
      record({ rate_limited: false, passed: true }),
    ];
    let calls = 0;
    const waits: number[] = [];
    const notified: number[] = [];

    const result = await runOnceAllowingRateLimits(task, config, 1, {
      runImpl: async () => outcomes[calls++]!,
      sleepImpl: async (ms) => void waits.push(ms),
      onRateLimit: (attempt) => void notified.push(attempt),
    });

    expect(calls).toBe(3);
    expect(result.score.passed).toBe(true);
    expect(result.run.rate_limited).toBe(false);
    // Backs off between whole-run attempts too, not just between requests.
    expect(waits).toEqual([5000, 10_000]);
    expect(notified).toEqual([1, 2]);
  });

  it('stops after the retry budget and records the rate-limited run honestly', async () => {
    let calls = 0;
    const result = await runOnceAllowingRateLimits(task, config, 1, {
      retries: 2,
      runImpl: async () => {
        calls++;
        return record({ rate_limited: true, passed: false });
      },
      sleepImpl: async () => {},
    });

    expect(calls).toBe(3);
    expect(result.run.rate_limited).toBe(true);
    expect(result.score.passed).toBe(false);
  });

  it('does not retry a run that failed for any other reason', async () => {
    let calls = 0;
    const result = await runOnceAllowingRateLimits(task, config, 1, {
      runImpl: async () => {
        calls++;
        return record({ rate_limited: false, passed: false });
      },
      sleepImpl: async () => {},
    });

    expect(calls).toBe(1);
    expect(result.score.passed).toBe(false);
  });
});

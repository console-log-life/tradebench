# TradeBench eval run

- Generated: 2026-12-25T09:26:34.188Z
- Tasks: 1, repeats per task (k): 3
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 0/1 (0%) | 67% | 2.7 | 2.3 | 0 | 0 | 0/3 | 134943 ms | 7229 |
> `groq:openai/gpt-oss-120b`: 1 of 3 runs were still rate limited by the provider after retries. Those are not agent failures.

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 0/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 1 run(s): assertion: the lead is marked escalated rather than quietly dropped
- 1 run(s): assertion: the escalation says what is missing
- 1 run(s): llm error

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 17-ambiguous-no-address | ambiguous_lead | FAIL | 2/3 | 2.7 | 0 | assertion: the lead is marked escalated rather than quietly dropped (expected "escalated", found "new") |

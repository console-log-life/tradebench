# TradeBench eval run

- Generated: 2026-12-24T17:05:23.315Z
- Tasks: 1, repeats per task (k): 3
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 0/1 (0%) | 33% | 3.3 | 3 | 0 | 0 | 2/3 | 1834 ms | 8189 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 0/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 2 run(s): assertion: no half-filled customer record
- 2 run(s): side effect
- 1 run(s): assertion: the lead is marked escalated rather than quietly dropped
- 1 run(s): assertion: the escalation says what is missing

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 17-ambiguous-no-address | ambiguous_lead | FAIL | 1/3 | 3.3 | 0 | assertion: no half-filled customer record (expected 40, found 41) |

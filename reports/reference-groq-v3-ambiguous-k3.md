# TradeBench eval run

- Generated: 2026-12-28T07:10:52.866Z
- Tasks: 1, repeats per task (k): 3
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 1/1 (100%) | 100% | 3 | 3 | 0 | 0 | 0/3 | 19615 ms | 9293 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 1/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- nothing failed

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 17-ambiguous-no-address | ambiguous_lead | pass | 3/3 | 3 | 0 |  |

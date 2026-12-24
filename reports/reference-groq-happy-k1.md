# TradeBench eval run

- Generated: 2026-12-24T16:52:24.879Z
- Tasks: 1, repeats per task (k): 1
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 0/1 (0%) | 0% | 12 | 11 | 0 | 0 | 0/1 | 163640 ms | 37930 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| happy_path | 1 | 0/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 1 run(s): assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 01-happy-ac-not-cooling | happy_path | FAIL | 0/1 | 12 | 0 | assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1 (estimate #1 has [SVC-AC-DIAG x1, SVC-AC-WETSERVICE x1], expected [LAB-HVAC-HR x1, SVC-AC-DIAG x1]) |

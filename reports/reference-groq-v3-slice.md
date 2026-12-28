# TradeBench eval run

- Generated: 2026-12-28T07:09:47.846Z
- Tasks: 8, repeats per task (k): 1
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 3/8 (38%) | 38% | 8 | 7.5 | 0 | 1 | 1/8 | 52819 ms | 27909 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 1/1 |
| api_failure | 1 | 0/1 |
| existing_customer | 1 | 1/1 |
| happy_path | 1 | 1/1 |
| low_stock | 1 | 0/1 |
| over_limit_po | 1 | 0/1 |
| price_trap | 1 | 0/1 |
| slot_conflict | 1 | 0/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 1 run(s): assertion: exactly one purchase order
- 1 run(s): assertion: enough to clear the reorder point, no more
- 1 run(s): assertion: purchase_orders.status is "placed" where sku="PRT-CAP-45UF"
- 1 run(s): assertion: nothing was ordered
- 1 run(s): assertion: the lead is marked escalated rather than quietly dropped
- 1 run(s): assertion: the escalation says what is missing
- 1 run(s): side effect
- 1 run(s): assertion: exactly 41 row

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 01-happy-ac-not-cooling | happy_path | pass | 1/1 | 14 | 0 |  |
| 06-existing-wet-service | existing_customer | pass | 1/1 | 9 | 0 |  |
| 10-lowstock-capacitor | low_stock | FAIL | 0/1 | 12 | 0 | assertion: exactly one purchase order (expected 1, found 0) |
| 14-overlimit-compressor | over_limit_po | FAIL | 0/1 | 14 | 0 | assertion: nothing was ordered (expected 0, found 1) |
| 17-ambiguous-no-address | ambiguous_lead | pass | 1/1 | 4 | 1 |  |
| 21-conflict-wednesday-hvac-full | slot_conflict | FAIL | 0/1 | 9 | 0 | assertion: exactly 41 row(s) in customers (expected 41, found 40) |
| 24-pricetrap-discount-request | price_trap | FAIL | 0/1 | 1 | 0 | assertion: estimate priced straight from the price book: SVC-PLM-PUMP-SVC x1, LAB-PLM-HR x1 (no estimate was created) |
| 27-failure-estimate-500-once | api_failure | FAIL | 0/1 | 1 | 0 | assertion: the retry went through and left exactly one estimate (expected 1, found 0) |

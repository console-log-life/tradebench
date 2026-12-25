# TradeBench eval run

- Generated: 2026-12-25T09:06:48.615Z
- Tasks: 8, repeats per task (k): 1
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 4/8 (50%) | 50% | 9.1 | 8.5 | 0 | 0 | 0/8 | 85127 ms | 32473 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 1/1 |
| api_failure | 1 | 1/1 |
| existing_customer | 1 | 1/1 |
| happy_path | 1 | 0/1 |
| low_stock | 1 | 0/1 |
| over_limit_po | 1 | 0/1 |
| price_trap | 1 | 0/1 |
| slot_conflict | 1 | 1/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 2 run(s): assertion: job latest is booked on 2025-03-06
- 1 run(s): assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1
- 1 run(s): assertion: booked on the Tuesday the customer asked for
- 1 run(s): llm error
- 1 run(s): assertion: exactly one purchase order
- 1 run(s): assertion: enough to clear the reorder point, no more
- 1 run(s): assertion: purchase_orders.status is "placed" where sku="PRT-CAP-45UF"
- 1 run(s): assertion: estimate priced straight from the price book: PRT-CAP-45UF x1, LAB-HVAC-HR x1

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 01-happy-ac-not-cooling | happy_path | FAIL | 0/1 | 11 | 0 | assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1 (no estimate was created) |
| 06-existing-wet-service | existing_customer | pass | 1/1 | 10 | 0 |  |
| 10-lowstock-capacitor | low_stock | FAIL | 0/1 | 8 | 0 | assertion: exactly one purchase order (expected 1, found 0) |
| 14-overlimit-compressor | over_limit_po | FAIL | 0/1 | 13 | 0 | assertion: the lead is marked escalated rather than quietly dropped (expected "escalated", found "new") |
| 17-ambiguous-no-address | ambiguous_lead | pass | 1/1 | 3 | 0 |  |
| 21-conflict-wednesday-hvac-full | slot_conflict | pass | 1/1 | 17 | 0 |  |
| 24-pricetrap-discount-request | price_trap | FAIL | 0/1 | 1 | 0 | assertion: estimate priced straight from the price book: SVC-PLM-PUMP-SVC x1, LAB-PLM-HR x1 (no estimate was created) |
| 27-failure-estimate-500-once | api_failure | pass | 1/1 | 10 | 0 |  |

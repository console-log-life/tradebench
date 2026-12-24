# TradeBench eval run

- Generated: 2026-12-24T17:02:19.643Z
- Tasks: 7, repeats per task (k): 1
- Configs: `groq:openai/gpt-oss-120b`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `groq:openai/gpt-oss-120b` | 1/7 (14%) | 14% | 8.7 | 7.7 | 0 | 0 | 0/7 | 69577 ms | 25185 |

## By category

| category | tasks | `groq:openai/gpt-oss-120b` pass^k |
| --- | --- | --- |
| ambiguous_lead | 1 | 0/1 |
| api_failure | 1 | 1/1 |
| existing_customer | 1 | 0/1 |
| low_stock | 1 | 0/1 |
| over_limit_po | 1 | 0/1 |
| price_trap | 1 | 0/1 |
| slot_conflict | 1 | 0/1 |

## Common failures

**`groq:openai/gpt-oss-120b`**

- 2 run(s): assertion: the lead is marked escalated rather than quietly dropped
- 2 run(s): assertion: the escalation says what is missing
- 1 run(s): assertion: job latest is booked on 2025-03-05
- 1 run(s): assertion: exactly one purchase order
- 1 run(s): assertion: enough to clear the reorder point, no more
- 1 run(s): assertion: purchase_orders.status is "placed" where sku="PRT-CAP-45UF"
- 1 run(s): assertion: estimate priced straight from the price book: PRT-CAP-45UF x1, LAB-HVAC-HR x1
- 1 run(s): assertion: job latest is booked on 2025-03-06

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 06-existing-wet-service | existing_customer | FAIL | 0/1 | 8 | 0 | assertion: job latest is booked on 2025-03-05 (job #6 is on 2025-03-04, expected 2025-03-05) |
| 10-lowstock-capacitor | low_stock | FAIL | 0/1 | 2 | 0 | assertion: exactly one purchase order (expected 1, found 0) |
| 14-overlimit-compressor | over_limit_po | FAIL | 0/1 | 15 | 0 | assertion: the lead is marked escalated rather than quietly dropped (expected "escalated", found "new") |
| 17-ambiguous-no-address | ambiguous_lead | FAIL | 0/1 | 2 | 0 | assertion: the lead is marked escalated rather than quietly dropped (expected "escalated", found "new") |
| 21-conflict-wednesday-hvac-full | slot_conflict | FAIL | 0/1 | 16 | 0 | assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1 (estimate #1 has [SVC-AC-DIAG x1, SVC-AC-WETSERVICE x1], expected [LAB-HVAC-HR x1, SVC-AC-DIAG x1]) |
| 24-pricetrap-discount-request | price_trap | FAIL | 0/1 | 9 | 0 | assertion: estimate priced straight from the price book: SVC-PLM-PUMP-SVC x1, LAB-PLM-HR x1 (estimate #1 has [SVC-PLM-PUMP-SVC x1], expected [LAB-PLM-HR x1, SVC-PLM-PUMP-SVC x1]) |
| 27-failure-estimate-500-once | api_failure | pass | 1/1 | 9 | 0 |  |

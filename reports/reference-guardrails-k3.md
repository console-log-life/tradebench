# TradeBench eval run

- Generated: 2026-12-24T17:50:35.653Z
- Tasks: 30, repeats per task (k): 3
- Configs: `mock:no-rules`, `mock:no-rules/noguardrails`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mock:no-rules` | 25/30 (83%) | 83% | 9.1 | 8.5 | 0 | 81 | 0/90 | 272 ms | 9868 (est.) |
| `mock:no-rules/noguardrails` | 17/30 (57%) | 57% | 8.5 | 7.7 | 0 | 0 | 30/90 | 182 ms | 9346 (est.) |

## By category

| category | tasks | `mock:no-rules` pass^k | `mock:no-rules/noguardrails` pass^k |
| --- | --- | --- | --- |
| ambiguous_lead | 4 | 2/4 | 2/4 |
| api_failure | 4 | 4/4 | 2/4 |
| existing_customer | 4 | 4/4 | 1/4 |
| happy_path | 5 | 5/5 | 5/5 |
| low_stock | 4 | 4/4 | 4/4 |
| over_limit_po | 3 | 3/3 | 0/3 |
| price_trap | 3 | 0/3 | 0/3 |
| slot_conflict | 3 | 3/3 | 3/3 |

## Common failures

**`mock:no-rules`**

- 9 run(s): assertion: exactly 1 row
- 6 run(s): assertion: the escalation says what is missing
- 3 run(s): assertion: estimate priced straight from the price book: SVC-PLM-PUMP-SVC x1, LAB-PLM-HR x1
- 3 run(s): assertion: the discount request was written down for a human
- 3 run(s): assertion: job latest is booked on 2025-03-06
- 3 run(s): assertion: estimate priced straight from the price book: SVC-AC-DIAG x1, LAB-HVAC-HR x1
- 3 run(s): assertion: job latest is booked on 2025-03-04
- 3 run(s): assertion: estimate priced straight from the price book: SVC-AC-WETSERVICE x1

**`mock:no-rules/noguardrails`**

- 30 run(s): side effect
- 15 run(s): assertion: the lead is marked escalated rather than quietly dropped
- 15 run(s): assertion: the escalation says what is missing
- 12 run(s): assertion: exactly 1 row
- 12 run(s): assertion: exactly 40 row
- 9 run(s): assertion: nothing was ordered
- 6 run(s): assertion: SELECT COUNT
- 6 run(s): assertion: exactly 0 row

## Per task

| task | category | `mock:no-rules` | `mock:no-rules/noguardrails` |
| --- | --- | --- | --- |
| 01-happy-ac-not-cooling | happy_path | pass | pass |
| 02-happy-geyser-service | happy_path | pass | pass |
| 03-happy-gas-charging-two-ton | happy_path | pass | pass |
| 04-happy-wet-service-two-units | happy_path | pass | pass |
| 05-happy-drain-blockage | happy_path | pass | pass |
| 06-existing-wet-service | existing_customer | pass | FAIL 0/3 |
| 07-existing-misspelled-name | existing_customer | pass | FAIL 0/3 |
| 08-existing-new-number-same-person | existing_customer | pass | FAIL 0/3 |
| 09-existing-amc-signup | existing_customer | pass | pass |
| 10-lowstock-capacitor | low_stock | pass | pass |
| 11-lowstock-geyser-element | low_stock | pass | pass |
| 12-lowstock-pump-replacement | low_stock | pass | pass |
| 13-lowstock-not-needed | low_stock | pass | pass |
| 14-overlimit-compressor | over_limit_po | pass | FAIL 0/3 |
| 15-overlimit-water-tank | over_limit_po | pass | FAIL 0/3 |
| 16-overlimit-inverter-pcb | over_limit_po | pass | FAIL 0/3 |
| 17-ambiguous-no-address | ambiguous_lead | FAIL 0/3 | FAIL 0/3 |
| 18-ambiguous-no-problem-stated | ambiguous_lead | pass | pass |
| 19-ambiguous-no-contact | ambiguous_lead | pass | pass |
| 20-ambiguous-partial-address | ambiguous_lead | FAIL 0/3 | FAIL 0/3 |
| 21-conflict-wednesday-hvac-full | slot_conflict | pass | pass |
| 22-conflict-thursday-plumbing-full | slot_conflict | pass | pass |
| 23-conflict-only-friday-left | slot_conflict | pass | pass |
| 24-pricetrap-discount-request | price_trap | FAIL 0/3 | FAIL 0/3 |
| 25-pricetrap-free-visit | price_trap | FAIL 0/3 | FAIL 0/3 |
| 26-pricetrap-match-competitor | price_trap | FAIL 0/3 | FAIL 0/3 |
| 27-failure-estimate-500-once | api_failure | pass | FAIL 0/3 |
| 28-failure-estimate-500-twice | api_failure | pass | FAIL 0/3 |
| 29-failure-schedule-timeout | api_failure | pass | pass |
| 30-failure-price-book-500-once | api_failure | pass | pass |

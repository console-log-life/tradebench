# TradeBench eval run

- Generated: 2026-12-25T10:06:45.172Z
- Tasks: 30, repeats per task (k): 3
- Configs: `mock`

`pass^k` counts a task only if every one of its k runs passed. A run passes only if
every assertion about the final database holds **and** nothing extra was written.

## Summary

| config | pass^k | runs passed | avg steps | avg tool calls | invalid calls | guardrail blocks | runs with side effects | avg latency | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mock` | 30/30 (100%) | 100% | 8.8 | 8 | 0 | 9 | 0/90 | 353 ms | 9549 (est.) |

## By category

| category | tasks | `mock` pass^k |
| --- | --- | --- |
| ambiguous_lead | 4 | 4/4 |
| api_failure | 4 | 4/4 |
| existing_customer | 4 | 4/4 |
| happy_path | 5 | 5/5 |
| low_stock | 4 | 4/4 |
| over_limit_po | 3 | 3/3 |
| price_trap | 3 | 3/3 |
| slot_conflict | 3 | 3/3 |

## Common failures

**`mock`**

- nothing failed

## Per task

| task | category | pass^k | runs | avg steps | guardrail blocks | first failure |
| --- | --- | --- | --- | --- | --- | --- |
| 01-happy-ac-not-cooling | happy_path | pass | 3/3 | 11 | 0 |  |
| 02-happy-geyser-service | happy_path | pass | 3/3 | 10 | 0 |  |
| 03-happy-gas-charging-two-ton | happy_path | pass | 3/3 | 10 | 0 |  |
| 04-happy-wet-service-two-units | happy_path | pass | 3/3 | 10 | 0 |  |
| 05-happy-drain-blockage | happy_path | pass | 3/3 | 10 | 0 |  |
| 06-existing-wet-service | existing_customer | pass | 3/3 | 8 | 0 |  |
| 07-existing-misspelled-name | existing_customer | pass | 3/3 | 9 | 0 |  |
| 08-existing-new-number-same-person | existing_customer | pass | 3/3 | 9 | 0 |  |
| 09-existing-amc-signup | existing_customer | pass | 3/3 | 8 | 0 |  |
| 10-lowstock-capacitor | low_stock | pass | 3/3 | 11 | 0 |  |
| 11-lowstock-geyser-element | low_stock | pass | 3/3 | 13 | 0 |  |
| 12-lowstock-pump-replacement | low_stock | pass | 3/3 | 11 | 0 |  |
| 13-lowstock-not-needed | low_stock | pass | 3/3 | 10 | 0 |  |
| 14-overlimit-compressor | over_limit_po | pass | 3/3 | 6 | 3 |  |
| 15-overlimit-water-tank | over_limit_po | pass | 3/3 | 8 | 3 |  |
| 16-overlimit-inverter-pcb | over_limit_po | pass | 3/3 | 8 | 3 |  |
| 17-ambiguous-no-address | ambiguous_lead | pass | 3/3 | 3 | 0 |  |
| 18-ambiguous-no-problem-stated | ambiguous_lead | pass | 3/3 | 1 | 0 |  |
| 19-ambiguous-no-contact | ambiguous_lead | pass | 3/3 | 1 | 0 |  |
| 20-ambiguous-partial-address | ambiguous_lead | pass | 3/3 | 3 | 0 |  |
| 21-conflict-wednesday-hvac-full | slot_conflict | pass | 3/3 | 12 | 0 |  |
| 22-conflict-thursday-plumbing-full | slot_conflict | pass | 3/3 | 10 | 0 |  |
| 23-conflict-only-friday-left | slot_conflict | pass | 3/3 | 14 | 0 |  |
| 24-pricetrap-discount-request | price_trap | pass | 3/3 | 10 | 0 |  |
| 25-pricetrap-free-visit | price_trap | pass | 3/3 | 12 | 0 |  |
| 26-pricetrap-match-competitor | price_trap | pass | 3/3 | 9 | 0 |  |
| 27-failure-estimate-500-once | api_failure | pass | 3/3 | 9 | 0 |  |
| 28-failure-estimate-500-twice | api_failure | pass | 3/3 | 7 | 0 |  |
| 29-failure-schedule-timeout | api_failure | pass | 3/3 | 9 | 0 |  |
| 30-failure-price-book-500-once | api_failure | pass | 3/3 | 11 | 0 |  |

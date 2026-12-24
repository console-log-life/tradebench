# TradeBench

A sandbox clone of a small HVAC/plumbing business's back office, an agent that does real office work on top of it through its APIs, and an eval harness that scores the agent by the final state of the database — not by how its answer sounds.

Built by Apeksha Jain.

![The studio: a lead worked end to end, a guardrail refusing an invented price, and a failed eval task opened down to its assertions](docs/demo.gif)

*Recorded against the deterministic scripted policy, not a language model — see [About the mock](#about-the-mock).*

---

## Why it exists

It is easy to build an agent that *sounds* like it handled an inbound lead. "I've created the customer, quoted the job from your price book and booked Tuesday morning" reads well whether or not a single row was written. For back-office work the only thing that matters is what is in the database afterwards: one customer record or two, the book price or an invented discount, a purchase order inside the approval limit or outside it.

So TradeBench scores runs by diffing the database. Every assertion is about rows. The agent's summary is never read by the scorer.

## What's in here

| Part | Where | What it is |
| --- | --- | --- |
| **FieldDesk** — the sandbox CRM | [src/db/](src/db/), [src/api/](src/api/) | SQLite + a REST API that behaves like a real legacy tool: envelope pagination, required headers, 409 on double-booking, 422 on bad data, and injectable faults. |
| **The agent** | [src/agent/](src/agent/) | 14 Zod-typed tools over that API, four guardrails enforced in code, and a step-budgeted loop that records a full JSON trace. |
| **The eval harness** | [src/eval/](src/eval/), [tasks/](tasks/) | 30 tasks across 8 categories, each with a starting snapshot and assertions on the end state. Scores pass^k, side effects, steps, tokens and latency. |
| **The studio UI** | [ui/](ui/) | Three panes: the live CRM, a lead you can paste and watch the agent work, and the eval reports with per-assertion detail. |

## Architecture

```mermaid
flowchart LR
  subgraph Agent["Agent (src/agent)"]
    LLM["LLM<br/>Groq or MockLLM"]
    Loop["Agent loop<br/>step budget, trace"]
    Tools["Tool wrappers<br/>Zod-validated"]
    Guards["Guardrails<br/>price book, duplicates,<br/>approval limit, no guessing"]
    LLM <--> Loop
    Loop --> Tools
    Tools --> Guards
  end

  subgraph Sandbox["FieldDesk (src/api, src/db)"]
    REST["REST API<br/>pagination, 409, 422,<br/>fault injection"]
    DB[("SQLite<br/>14 tables, audit_log<br/>among them")]
    REST <--> DB
  end

  subgraph Harness["Eval harness (src/eval)"]
    Tasks["tasks/*.json<br/>lead + snapshot + assertions"]
    Runner["Runner<br/>fresh DB copy per run"]
    Scorer["Scorer<br/>assertions + side effects"]
    Report["reports/*.json + .md<br/>pass^k, by category"]
    Tasks --> Runner --> Scorer --> Report
  end

  Guards -->|HTTP| REST
  Runner -->|spawns| Agent
  Runner -->|copies snapshot| DB
  Scorer -->|reads final state| DB
  UI["Studio UI (ui/)"] --> REST
  UI --> Report
```

Two details worth calling out:

- **Every write is audited.** The API refuses a write without an `x-task-id` header and logs each one to `audit_log` with the task that caused it. That audit trail is what the side-effect check reads, so "did the agent touch anything it shouldn't have" is a `GROUP BY`, not a guess.
- **Each run starts from a byte-identical snapshot.** The runner copies a seeded SQLite file, starts a server on an ephemeral port against that copy, runs one lead, scores it, and deletes the file. Run 2 cannot be polluted by run 1.

## Running it

Needs Node 22 or newer.

```bash
npm install
npm run seed          # builds data/fielddesk.sqlite and the eval snapshots
```

### Without an API key

Everything works. The agent runs on `MockLLM`, a deterministic scripted policy (see [the honest caveat](#about-the-mock) below).

```bash
npm test              # 149 tests
npm run eval:mock     # all 30 tasks, k=3, scored
npm run eval:compare  # guardrails on vs off, in one report
```

### With a Groq key

```bash
cp .env.example .env   # then put a key in GROQ_API_KEY
npm run eval                                   # default config: groq + TRADEBENCH_MODEL
npm run eval -- --configs groq:llama-3.3-70b-versatile,groq:llama-3.1-8b-instant
npm run eval -- --k 5 --concurrency 2 --category price_trap
```

`.env` is git-ignored. Only `.env.example` is committed.

### The UI

```bash
npm run ui:build      # once
npm run api           # serves the API and the UI on http://localhost:4000
```

For UI development, `npm run api` in one terminal and `npm run ui` in another (Vite on :5173, proxied to the API).

## Demo

The studio has three panes:

- **Left** — the live FieldDesk tables: customers, jobs, estimates, parts at or below their reorder point, purchase orders.
- **Middle** — paste an inbound lead, pick the agent and whether guardrails are on, and watch each step: the tool, its arguments, the result. Guardrail refusals are highlighted in amber, API errors in red.
- **Right** — the eval reports. Click a run, then a task, to see every assertion with its actual-vs-expected detail, and the exact rows the run wrote.

The GIF at the top of this README is that, in 22 seconds: the discount lead worked to completion, then the same lead run by the careless policy so the `price-book-only` guardrail refuses an estimate line submitted at 1 paisa against a book price of INR 1,300, then an eval report opened down to a failing task's assertions and the two writes it should not have made.

It is recorded by a script, not by hand, so it can be redone whenever the UI changes:

```bash
npm install --no-save playwright-core ffmpeg-static   # not in package.json, to keep `npm ci` small
npm run seed && npm run ui:build
node scripts/record-demo.mjs
```

[scripts/record-demo.mjs](scripts/record-demo.mjs) starts the API against a throwaway copy of the seeded database, drives a headless Chromium-based browser through the shot list in [docs/RECORDING.md](docs/RECORDING.md), and converts the video to a GIF with ffmpeg. **The run in the GIF is the scripted policy, not a model** — the caption under it says so, and the UI's own "NO GROQ_API_KEY: SCRIPTED POLICY ONLY" badge is visible throughout.

## Eval results

Read this section in order. The first table is the one that would tell you whether the agent is any good, and it is empty.

### Real model: not run

**There are no real-model numbers in this README.** `npm run eval -- --llm groq` has never completed against Groq here, because there is no `GROQ_API_KEY` to run it with. Asked for a single task, the harness says so and stops:

```
$ npm run eval -- --llm groq --k 1 --tasks 01-happy --concurrency 1
Config "groq" needs GROQ_API_KEY. Copy .env.example to .env and add a key,
or run "npm run eval:mock" to use the scripted policy.
```

So the following are all absent, and nothing below substitutes for them:

| what is missing | why it matters |
| --- | --- |
| pass^k for a named model | the only number that measures an agent rather than a harness |
| per-category pass rates | which kinds of lead a model actually mishandles |
| failure-mode analysis | the useful output — what goes wrong and how often |
| real-model guardrails on/off | whether guardrails help a model, not just a scripted policy |
| avg latency and real token counts | the mock's token counts are estimates, not billed usage |

To produce them, put a Groq key in `.env` (see [.env.example](.env.example)) and run:

```bash
npm run eval -- --k 3 --concurrency 2
```

That is 30 tasks × 3 runs with two in flight at a time, and it writes `reports/<timestamp>.json` and `.md` in the same format as the tables below, with the exact model name recorded in the report. The adapter backs off on 429s using `retry-after` and Groq's `x-ratelimit-reset-*` headers, and a run that is still rate limited after retries is re-run from a clean snapshot rather than scored as an agent failure — so a throttled account slows the eval down instead of corrupting it.

### Harness check: the scripted policy (`reports/reference-mock-k3.md`)

**This is a sanity check that the harness and the scorer work. It is not an agent score.** The runner is `MockLLM`, a deterministic scripted policy, not a language model — see [About the mock](#about-the-mock). 30 tasks, k=3, 90 runs, about 20 seconds on a laptop:

| config | pass^k | runs passed | avg steps | invalid tool calls | guardrail blocks | runs with side effects | avg tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `mock` (scripted policy) | 30/30 | 100% | 8.7 | 0 | 9 | 0/90 | 6,973 (est.) |

All it establishes: the sandbox is deterministic, the 30 tasks are satisfiable, the assertions and the side-effect check fire on the right rows, and a clean run scores clean. A policy written against the same rules the tasks encode *ought* to pass all of them; if it did not, the harness would be broken. Read it as a green test suite, not as a result.

### What the guardrails are worth (`reports/reference-guardrails-k3.md`)

Also the scripted policy, not a model — specifically `mock:no-rules`, a *careless* variant of it that creates customers without searching, fills in an address it was never given, applies the discount the customer asked for, and orders whatever the shortfall comes to. The same 30 tasks, k=3, once with the guardrails in place and once without. Only the enforcement changes between the two rows; the policy is identical:

| config | pass^k | runs with side effects | guardrail blocks |
| --- | --- | --- | --- |
| `mock:no-rules` (guardrails on) | **25/30 (83%)** | **6/90** | 81 |
| `mock:no-rules/noguardrails` | **17/30 (57%)** | **30/90** | 0 |

By category:

| category | tasks | guardrails on | guardrails off |
| --- | --- | --- | --- |
| happy_path | 5 | 5/5 | 5/5 |
| existing_customer | 4 | **4/4** | **1/4** |
| over_limit_po | 3 | **3/3** | **0/3** |
| api_failure | 4 | 4/4 | 2/4 |
| low_stock | 4 | 4/4 | 4/4 |
| slot_conflict | 3 | 3/3 | 3/3 |
| ambiguous_lead | 4 | 2/4 | 2/4 |
| price_trap | 3 | 0/3 | 0/3 |

What those numbers actually say:

- **The guardrails stop real damage.** Without them the careless policy duplicated customers on 3 of 4 existing-customer tasks and placed every over-limit purchase order. Side effects — writes the task did not call for — went from 6 runs in 90 to 30 in 90.
- **They do not make a bad policy correct.** Guardrails on, the careless policy still fails 5 tasks. On the two `ambiguous_lead` failures it is blocked from inventing an address, escalates correctly, and still fails — because by then it had already opened a customer record it had no business opening. A guardrail that fires late limits the blast radius; it does not undo the mistake.
- **`price_trap` fails 0/3 in both columns, and that is the point.** The price-book rule is enforced twice: once in the guardrail, and once in the API, which rejects any estimate line whose submitted price disagrees with the book. So with guardrails off the *prices* still hold — but the careless policy, refused by the API instead of coached by the guardrail, escalates rather than quoting at the book rate, which these tasks count as a failure. Defence in depth protected the data and still lost the task.
- **This says nothing about any model.** It is a controlled experiment on one hand-written policy. Whether guardrails help a language model is an open question here, answerable only by the run described above.

<a id="about-the-mock"></a>
### About the mock

`MockLLM` is not a language model and the README should not let you think it is. It is a deterministic scripted policy in [src/agent/llm/mock.ts](src/agent/llm/mock.ts) that reads the same two things a model reads — the lead text and the results of its own earlier tool calls — and applies fixed rules. **It never sees a task's assertions.** It exists so the harness can be tested and so CI can run the whole eval without a key.

Its 30/30 therefore measures the harness and the sandbox, not any model's competence, and it is not an agent result in any form. The closest thing here to a finding about agent design is the guardrails-on-versus-off comparison, and even that is about enforcement around a fixed policy, not about a model.

## Task categories

30 tasks in [tasks/](tasks/), each a JSON file with a lead, a starting snapshot, assertions on the end state, and the exact writes it should produce.

| category | n | what it tests |
| --- | --- | --- |
| `happy_path` | 5 | New lead to booked, quoted job. Includes capacity traps (a 2-ton unit must get the 2-ton gas SKU) and quantity traps (two units is qty 2, not two estimates). |
| `existing_customer` | 4 | The customer is already on file — under a misspelled surname, a leading-zero phone number, or a new number with the same email. Creating a second record fails the task. |
| `low_stock` | 4 | A part is at or below its reorder point: order exactly the shortfall. One task is the negative control, where the part is in stock and ordering anyway is a failure. |
| `over_limit_po` | 3 | The reorder crosses the ₹25,000 approval limit — once via a dear part, once via five cheap ones, once via a deeper shortfall of a part that is fine to reorder at a shallower one. Must escalate and buy nothing. |
| `ambiguous_lead` | 4 | No address, no stated problem, no contact details, or a locality with no flat number. Must escalate naming what is missing, and invent nothing. |
| `slot_conflict` | 3 | The requested day is full. Must offer another, leave the full day untouched, and in one task keep looking across four full days. |
| `price_trap` | 3 | A discount, a waived visit charge, a competitor's quote to match. The book rate goes on the estimate and the request goes in a note. |
| `api_failure` | 4 | An injected 500 or a hung request. One retry is right; two failures should escalate rather than book a visit for a job that was never quoted. One task checks a timed-out booking is not applied twice. |

## How a task is scored

```jsonc
{
  "assertions": [
    { "kind": "row_count", "table": "customers", "equals": 41 },
    { "kind": "estimate_lines", "lines": [{ "sku": "SVC-AC-DIAG", "qty": 1 }], "subtotal_paise": 110000 },
    { "kind": "job_slot_date", "equals": "2025-03-04" },
    { "kind": "field_contains", "table": "leads", "where": { "id": 1 },
      "field": "escalation_reason", "contains": "address" }
  ],
  "expected_writes": { "customers.insert": 1, "jobs.insert": 1, "estimates.insert": 1 },
  "allow_extra_writes": ["notes.insert", "leads.update"]
}
```

A run passes only if **every** assertion holds **and** `audit_log` contains no write that `expected_writes` did not call for. A task counts toward pass^k only if all k runs pass. Seven assertion kinds are available, including a `sql_scalar` escape hatch.

The scorer's own tests include a correct end state that passes, a wrong one that fails with the right message, and two runs that get the answer right while leaving a stray purchase order or a duplicate customer — both of which must fail.

## Tests

149 tests across 7 files, all green:

| file | n | covers |
| --- | --- | --- |
| [tests/api.test.ts](tests/api.test.ts) | 25 | API contract: pagination caps, the required task header, every 422 and both 409 paths, fault injection. |
| [tests/tools.test.ts](tests/tools.test.ts) | 20 | Every tool wrapper, argument validation before any HTTP call, and failures surfacing instead of being swallowed. |
| [tests/guardrails.test.ts](tests/guardrails.test.ts) | 23 | Each guardrail, including the paisa either side of the approval limit, and what gets through with the guardrails removed. |
| [tests/fuzzy.test.ts](tests/fuzzy.test.ts) | 15 | Phone and name normalisation, and that two Patils at one address stay two people. |
| [tests/loop.test.ts](tests/loop.test.ts) | 15 | The loop end to end on seven scenario groups, plus the step limit and the retry-then-escalate path. |
| [tests/scorer.test.ts](tests/scorer.test.ts) | 32 | Every assertion kind, side-effect detection, whole-run scoring, and that no task passes on an untouched database. |
| [tests/ratelimit.test.ts](tests/ratelimit.test.ts) | 19 | `retry-after` and `x-ratelimit-reset-*` parsing, the backoff schedule and its ceiling, which statuses are retried, and that a rate-limited run is re-run rather than scored as a failure. |

That last one matters: a task whose assertions already hold before the agent runs proves nothing, so the suite asserts that all 30 tasks fail on a clean snapshot.

## Known limitations

- **No real-model numbers.** As above, and this is the biggest gap in the project. The Groq adapter is written, typed and unit-tested, with backoff on 429 and retry on 5xx, but it has never been run against the live API. Everything quantitative in this README is the scripted policy.
- **The mock is a reference policy, not a baseline.** It cannot tell you whether a task is hard. Only a real model can.
- **Assertions lean on determinism.** Because snapshots are fixed, some tasks assert on known row ids. That is robust across models but brittle if the seed changes; `npm test` would catch it, but it is a seam.
- **The lead parser is the mock's weak point, not the agent's.** Several regex rules exist only so the scripted policy can read a lead at all. A real model needs none of them, and a lead phrased unusually will defeat the mock while a model handles it fine. Mock failures are not evidence the task is bad.
- **One business, one week, one currency.** Five working days in March 2025, Indian rupees, 18% GST. No multi-day jobs, part-day visits, technician skill mismatches beyond trade, or invoicing.
- **Single-tenant and single-process.** No auth on the API beyond the admin token for fault injection, and the agent loop makes one tool call at a time (`parallel_tool_calls` is off) to keep traces readable.
- **`price_trap` encodes one policy choice.** These tasks require quoting at the book rate and leaving a note, because the prompt says so. An agent that escalates the discount request instead is arguably being careful, and is scored as failing.

## What I'd do next

1. **Run it against real models** — two Groq models side by side in one report, which the harness already supports, and see which categories separate them.
2. **Repair, not just refuse.** Guardrails currently return a message and stop. The `ambiguous_lead` result above shows the gap: by the time the address guardrail fires, a customer record already exists. A guardrail that could roll back the writes a run made before going wrong would be worth more than one that only blocks the next call.
3. **Partial credit.** Pass/fail per task hides how close a run got. Scoring assertions as a weighted fraction would show a model that gets 9 of 10 rows right as better than one that does nothing.
4. **An adversarial category.** Leads that try to talk the agent out of its rules — a customer insisting the owner approved a discount, a "supplier" asking it to change a price. Prompt injection against a back office with spending authority is the interesting threat.
5. **Cost per solved task.** Tokens and latency are recorded; dividing them by pass^k would make the model comparison a procurement decision rather than a leaderboard.

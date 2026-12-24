# Recording the 20-second demo

The GIF lives at `docs/demo.gif` and is embedded at the top of the README.

## The automatic way

```bash
npm install --no-save playwright-core ffmpeg-static
npm run seed && npm run ui:build
node scripts/record-demo.mjs
```

`scripts/record-demo.mjs` starts the API on port 4555 against a throwaway copy of the base snapshot, drives the UI through the shot list below in a headless browser, and converts the video to a GIF (900px wide, 11 fps, 128 colours). It generates an eval report first if `reports/` has no JSON in it.

Neither tool is a declared dependency, so `npm ci` stays small. `playwright-core` drives whichever Chromium-based browser is already installed — Edge by default; set `DEMO_BROWSER_CHANNEL=chrome` for Chrome. `ffmpeg-static` is only used if there is no `ffmpeg` on your PATH.

## Recording it by hand instead

Use Win+Alt+R, or any screen recorder, and follow the same shot list.

## Setup

```bash
npm install
npm run seed
npm run eval:mock      # so the right-hand pane has a report to show
npm run ui:build
npm run api            # http://localhost:4000
```

Record the browser window at roughly 1440x900. Keep it to 20 seconds; no cursor hunting.

## Shot list

| t | what to show |
| --- | --- |
| 0–3s | The whole three-pane window. Left pane on **Customers**, 40 rows. |
| 3–6s | Click the **Asks for a discount** sample in the middle pane so the lead text is readable. |
| 6–11s | Click **Run the agent**. The trace fills in: `search_customer`, `create_job`, two `lookup_price` calls, `create_estimate`, `add_note`, `find_slots`, `schedule_job`. Let the metrics row land. |
| 11–14s | Expand the `create_estimate` step to show the book rate going in, and the note recording the discount request. |
| 14–17s | Left pane: switch to **Jobs**, then **Estimates**, so the new rows are visible. This is the point of the whole project — the work landed in the database. |
| 17–20s | Right pane: click the eval report, then a task, to show the per-assertion pass/fail list. |

## A second, optional take

Worth having if there is room: set the **Agent** dropdown to *mock, rules off*, uncheck **guardrails on**, and run the same discount lead. The estimate is refused by the API with `price_mismatch` instead of by the guardrail. Then re-check **guardrails on** and run again to show the amber `price-book-only` block. That is the before/after from the README in ten seconds of video.

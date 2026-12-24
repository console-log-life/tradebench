/**
 * Records docs/demo.gif by driving the studio UI in a headless browser.
 *
 * It needs two tools that are deliberately not in package.json, so that a normal
 * `npm ci` stays small:
 *
 *   npm install --no-save playwright-core ffmpeg-static
 *
 * playwright-core drives whatever Chromium-based browser is already installed
 * (Edge by default here, override with DEMO_BROWSER_CHANNEL). ffmpeg comes from
 * ffmpeg-static, or from PATH if you already have one.
 *
 *   npm run seed && npm run ui:build && node scripts/record-demo.mjs
 *
 * The shot list it follows is in docs/RECORDING.md.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, copyFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const OUT = resolve(root, 'docs', 'demo.gif');
const WORK = resolve(root, '.snapshots', 'demo-recording');
const PORT = Number(process.env.DEMO_PORT ?? 4555);
const CHANNEL = process.env.DEMO_BROWSER_CHANNEL ?? 'msedge';
const WIDTH = 1440;
const HEIGHT = 900;
const FPS = 11;
const GIF_WIDTH = 900;

function need(what, hint) {
  console.error(`Cannot record the demo: ${what}\n  ${hint}`);
  process.exit(1);
}

function findFfmpeg() {
  try {
    return require('ffmpeg-static');
  } catch {
    const probe = spawnSync('ffmpeg', ['-version'], { shell: true });
    if (probe.status === 0) return 'ffmpeg';
    return null;
  }
}

async function loadPlaywright() {
  try {
    return await import('playwright-core');
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await sleep(300);
  }
  return false;
}

async function main() {
  const playwright = await loadPlaywright();
  if (!playwright) need('playwright-core is not installed.', 'npm install --no-save playwright-core ffmpeg-static');
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) need('no ffmpeg found.', 'npm install --no-save ffmpeg-static, or put ffmpeg on your PATH');

  if (!existsSync(resolve(root, 'ui', 'dist', 'index.html'))) {
    need('the UI is not built.', 'npm run ui:build');
  }
  const baseSnapshot = resolve(root, '.snapshots', 'base.sqlite');
  if (!existsSync(baseSnapshot)) need('no base snapshot.', 'npm run seed');

  // A report to show in the right-hand pane. The comparison run has real
  // failures in it, which is what makes the assertion detail worth looking at.
  const reportsDir = resolve(root, 'reports');
  const hasReport = existsSync(reportsDir) && readdirSync(reportsDir).some((f) => f.endsWith('.json'));
  if (!hasReport) {
    console.log('No report JSON in reports/; generating one (scripted policy, k=1)...');
    const gen = spawnSync(
      'npx',
      ['tsx', 'src/eval/cli.ts', '--configs', 'mock:no-rules,mock:no-rules/noguardrails', '--k', '1', '--quiet'],
      { cwd: root, shell: true, stdio: 'inherit' },
    );
    if (gen.status !== 0) need('could not generate an eval report.', 'run npm run eval:compare yourself first');
  }

  // Record against a throwaway copy of the seeded database, so the demo always
  // starts from the same clean 40 customers.
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  const demoDb = resolve(WORK, 'demo.sqlite');
  copyFileSync(baseSnapshot, demoDb);

  console.log(`Starting the API on :${PORT}...`);
  const server = spawn('npx', ['tsx', 'src/api/main.ts'], {
    cwd: root,
    shell: true,
    env: { ...process.env, PORT: String(PORT), FIELDDESK_DB: demoDb },
    stdio: 'ignore',
  });

  let browser;
  try {
    if (!(await waitForServer(`http://127.0.0.1:${PORT}/api/health`))) {
      need('the API never came up.', 'try `npm run api` by hand and look at the error');
    }

    console.log(`Launching ${CHANNEL} (headless)...`);
    browser = await playwright.chromium.launch({ channel: CHANNEL, headless: true });
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      colorScheme: 'light',
      recordVideo: { dir: WORK, size: { width: WIDTH, height: HEIGHT } },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });

    const panes = page.locator('section.pane');
    const crm = panes.nth(0);
    const agent = panes.nth(1);
    const evals = panes.nth(2);

    // --- 0.0-2.5s: the whole window, 40 customers on the books -----------------
    await crm.getByRole('button', { name: 'Customers' }).click();
    await page.waitForTimeout(2500);

    // --- 2.5-4.0s: pick the lead that asks for a discount ----------------------
    await agent.getByRole('button', { name: 'Asks for a discount' }).click();
    await page.waitForTimeout(1500);

    // --- 4.0-7.0s: run it, and let the trace land -----------------------------
    await agent.getByRole('button', { name: /Run the agent/ }).click();
    await agent.locator('details.step').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1800);

    // --- 7.0-9.0s: open the estimate step, showing the price book rate ---------
    const estimateStep = agent.locator('details.step', { hasText: 'create_estimate' }).first();
    await estimateStep.scrollIntoViewIfNeeded();
    await estimateStep.locator('summary').click();
    await page.waitForTimeout(2000);

    // --- 9.0-11.0s: the rows actually landed in the database -------------------
    await crm.getByRole('button', { name: 'Estimates' }).click();
    await page.waitForTimeout(1000);
    await crm.getByRole('button', { name: 'Jobs' }).click();
    await page.waitForTimeout(1200);

    // --- 11.0-15.5s: same lead, rules off: the guardrail refuses the discount ---
    await agent.locator('select').nth(1).selectOption('mock:no-rules');
    await page.waitForTimeout(600);
    await agent.getByRole('button', { name: /Run the agent/ }).click();
    const blocked = agent.locator('details.step.blocked').first();
    await blocked.waitFor({ timeout: 30_000 });
    await blocked.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2600);

    // --- 15.5-20.5s: the eval report, down to the failing assertions -----------
    const firstReport = evals.locator('ul.reports button').first();
    await firstReport.click();
    await evals.locator('button.task-row').first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1200);

    const failing = evals.locator('button.task-row').filter({ hasText: 'fail' }).first();
    const target = (await failing.count()) > 0 ? failing : evals.locator('button.task-row').first();
    await target.scrollIntoViewIfNeeded();
    await target.click();
    await page.waitForTimeout(3000);

    await context.close();
    await browser.close();
    browser = undefined;

    const video = readdirSync(WORK).find((f) => f.endsWith('.webm'));
    if (!video) need('the browser produced no video.', 'check that recordVideo is supported by this browser build');
    const videoPath = resolve(WORK, video);

    mkdirSync(resolve(root, 'docs'), { recursive: true });
    console.log('Converting to GIF...');
    const filters = `fps=${FPS},scale=${GIF_WIDTH}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;
    const convert = spawnSync(ffmpeg, ['-y', '-i', videoPath, '-vf', filters, '-loop', '0', OUT], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    if (convert.status !== 0) {
      console.error(String(convert.stderr).split('\n').slice(-12).join('\n'));
      need('ffmpeg failed.', 'see the output above');
    }

    const bytes = statSync(OUT).size;
    console.log(`Wrote ${OUT} (${(bytes / 1_048_576).toFixed(2)} MB)`);
    if (bytes > 5 * 1_048_576) {
      console.log('Over 5 MB; re-encoding with fewer colours...');
      const second = spawnSync(
        ffmpeg,
        [
          '-y',
          '-i',
          videoPath,
          '-vf',
          `fps=9,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=64[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4`,
          '-loop',
          '0',
          OUT,
        ],
        { shell: false, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      if (second.status === 0) {
        console.log(`Re-encoded: ${(statSync(OUT).size / 1_048_576).toFixed(2)} MB`);
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
    // The server holds the demo database open for a moment after kill(), so the
    // first delete can fail on Windows. Try a few times, then leave it be.
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        rmSync(WORK, { recursive: true, force: true });
        break;
      } catch {
        await sleep(500);
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

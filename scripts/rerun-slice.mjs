/**
 * Re-runs exactly the real-model slice that produced reports/reference-groq-*,
 * so the before and after are the same tasks, the same k and the same model.
 *
 *   npm run eval:rerun-slice
 *
 * Needs GROQ_API_KEY in .env. Reports land in reports/ with a timestamp; rename
 * the two you want to keep to reference-groq-k1-partial-v2 and
 * reference-groq-ambiguous-k3-v2 rather than overwriting the originals.
 */
import { spawn } from 'node:child_process';

const MODEL = 'groq:openai/gpt-oss-120b';
const SLICE = ['01-happy', '06-existing', '10-lowstock', '14-overlimit', '17-ambiguous', '21-conflict', '24-pricetrap', '27-failure'];

// Steps, and therefore requests, from the first real run of each task.
const STEPS_FIRST_RUN = { '01-happy': 12, '06-existing': 8, '10-lowstock': 2, '14-overlimit': 15, '17-ambiguous': 2, '21-conflict': 16, '24-pricetrap': 9, '27-failure': 9 };
const REPEAT_STEPS = [2, 3, 4]; // the three 17-ambiguous runs

const sliceRequests = Object.values(STEPS_FIRST_RUN).reduce((a, b) => a + b, 0);
const repeatRequests = REPEAT_STEPS.reduce((a, b) => a + b, 0);

console.log(`TradeBench real-model slice, model ${MODEL}`);
console.log(`  pass 1: ${SLICE.length} tasks at k=1, concurrency 1`);
console.log(`  pass 2: 17-ambiguous at k=3, concurrency 1`);
console.log('');
console.log(`Estimated requests: ${sliceRequests + repeatRequests} (${sliceRequests} + ${repeatRequests}), one per agent step.`);
console.log('A Groq free key is capped at 100 requests a day. If yours is, this slice very nearly fills it.');
console.log('');

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', 'src/eval/cli.ts', ...args], { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`eval exited with code ${code}`))));
  });
}

await run(['--configs', MODEL, '--k', '1', '--concurrency', '1', '--tasks', SLICE.join(',')]);
await run(['--configs', MODEL, '--k', '3', '--concurrency', '1', '--tasks', '17-ambiguous']);

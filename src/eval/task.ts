import { z } from 'zod';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { assertionSchema } from './assertions.js';
import { SNAPSHOTS } from '../db/snapshots.js';

export const CATEGORIES = [
  'happy_path',
  'existing_customer',
  'low_stock',
  'over_limit_po',
  'ambiguous_lead',
  'slot_conflict',
  'price_trap',
  'api_failure',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const faultSchema = z.strictObject({
  method: z.enum(['GET', 'POST', 'PATCH', 'DELETE']),
  path: z.string().startsWith('/api/'),
  mode: z.enum(['status', 'timeout']),
  status: z.number().int().optional(),
  times: z.number().int().positive().optional(),
  after: z.number().int().nonnegative().optional(),
});

export const taskSchema = z.strictObject({
  id: z.string().min(3),
  category: z.enum(CATEGORIES),
  /** One line on what this task is actually testing. */
  description: z.string().min(10),
  snapshot: z.string().refine((s) => s in SNAPSHOTS, { message: 'unknown snapshot' }),
  lead: z.strictObject({
    channel: z.enum(['phone', 'whatsapp', 'email', 'web_form']),
    raw_text: z.string().min(10),
  }),
  faults: z.array(faultSchema).default([]),
  max_steps: z.number().int().positive().optional(),
  assertions: z.array(assertionSchema).min(1),
  /**
   * Exact insert/update counts the task needs, keyed "<table>.<action>".
   * Anything written that is not listed here is a side effect, and a side effect
   * is a failure: an extra customer or a stray purchase order is real damage.
   */
  expected_writes: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** Writes that are acceptable but not required, e.g. an extra explanatory note. */
  allow_extra_writes: z.array(z.string()).default([]),
});

export type Task = z.infer<typeof taskSchema>;

export const TASKS_DIR = resolve(process.cwd(), 'tasks');

export function loadTask(file: string): Task {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const parsed = taskSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`${file} is not a valid task:\n${issues}`);
  }
  return parsed.data;
}

export function loadTasks(dir = TASKS_DIR): Task[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const tasks = files.map((f) => loadTask(join(dir, f)));
  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.id)) throw new Error(`duplicate task id: ${t.id}`);
    seen.add(t.id);
  }
  return tasks;
}

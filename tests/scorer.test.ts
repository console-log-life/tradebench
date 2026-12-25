import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { freshDb } from './helpers.js';
import type { Db } from '../src/db/index.js';
import { checkAssertion, checkAssertions, describeAssertion, type Assertion } from '../src/eval/assertions.js';
import { findSideEffects, findMissingWrites, writeCounts } from '../src/eval/sideEffects.js';
import { scoreRun } from '../src/eval/scorer.js';
import { taskSchema, loadTasks } from '../src/eval/task.js';
import { parseLead } from '../src/agent/llm/mock.js';
import type { AgentRun } from '../src/agent/loop.js';

let db: Db;
beforeEach(() => {
  db = freshDb();
});
afterEach(() => db.close());

function audit(taskId: string, action: 'insert' | 'update', table: string): void {
  db.prepare(
    "INSERT INTO audit_log (task_id, actor, action, table_name, row_id, detail, created_at) VALUES (?, 'agent:test', ?, ?, '1', NULL, '2025-03-03')",
  ).run(taskId, action, table);
}

/** The end state a correct run of the "new lead, AC not cooling" task would leave. */
function buildCorrectEndState(): void {
  db.prepare(
    "INSERT INTO customers (name, phone, email, source, created_at) VALUES ('Zarina Mirza', '+919777000111', NULL, 'whatsapp', '2025-03-03')",
  ).run();
  const customerId = db.prepare('SELECT MAX(id) AS id FROM customers').get() as { id: number };
  db.prepare(
    "INSERT INTO properties (customer_id, address_line, city, pincode, equipment, access_notes) VALUES (?, 'Flat 11, Orchid Towers, Aundh', 'Pune', '411007', NULL, NULL)",
  ).run(customerId.id);
  const propertyId = db.prepare('SELECT MAX(id) AS id FROM properties').get() as { id: number };
  const slot = db
    .prepare("SELECT id FROM schedule_slots WHERE slot_date = '2025-03-04' AND status = 'free' LIMIT 1")
    .get() as { id: number };
  db.prepare(
    "INSERT INTO jobs (customer_id, property_id, title, trade, status, slot_id, technician_id, created_at) VALUES (?, ?, 'AC not cooling', 'hvac', 'scheduled', ?, 1, '2025-03-03')",
  ).run(customerId.id, propertyId.id, slot.id);
  const jobId = db.prepare('SELECT MAX(id) AS id FROM jobs').get() as { id: number };
  db.prepare("UPDATE schedule_slots SET status = 'booked', job_id = ? WHERE id = ?").run(jobId.id, slot.id);
  // SVC-AC-DIAG 450 + LAB-HVAC-HR 650 = 1100, plus 18% = 1298.
  db.prepare(
    "INSERT INTO estimates (job_id, customer_id, status, subtotal_paise, tax_paise, total_paise, created_at) VALUES (?, ?, 'draft', 110000, 19800, 129800, '2025-03-03')",
  ).run(jobId.id, customerId.id);
  const estimateId = db.prepare('SELECT MAX(id) AS id FROM estimates').get() as { id: number };
  for (const [sku, price] of [
    ['SVC-AC-DIAG', 45000],
    ['LAB-HVAC-HR', 65000],
  ] as const) {
    db.prepare(
      'INSERT INTO estimate_lines (estimate_id, sku, description, qty, unit_price_paise, amount_paise) VALUES (?, ?, ?, 1, ?, ?)',
    ).run(estimateId.id, sku, sku, price, price);
  }
  for (const [action, table] of [
    ['insert', 'customers'],
    ['insert', 'properties'],
    ['insert', 'jobs'],
    ['insert', 'estimates'],
    ['update', 'jobs'],
    ['update', 'schedule_slots'],
  ] as const) {
    audit('test-task', action, table);
  }
}

const TASK = taskSchema.parse({
  id: 'test-task',
  category: 'happy_path',
  description: 'a new lead worked end to end',
  snapshot: 'base',
  lead: { channel: 'whatsapp', raw_text: 'AC not cooling, Zarina Mirza 9777000111, Aundh 411007' },
  assertions: [
    { kind: 'row_count', table: 'customers', equals: 41 },
    { kind: 'estimate_lines', lines: [{ sku: 'SVC-AC-DIAG', qty: 1 }, { sku: 'LAB-HVAC-HR', qty: 1 }], subtotal_paise: 110000 },
    { kind: 'job_slot_date', equals: '2025-03-04' },
    { kind: 'row_count', table: 'purchase_orders', equals: 0 },
  ],
  expected_writes: {
    'customers.insert': 1,
    'properties.insert': 1,
    'jobs.insert': 1,
    'estimates.insert': 1,
    'jobs.update': 1,
    'schedule_slots.update': 1,
  },
});

const RUN: AgentRun = {
  task_id: 'test-task',
  lead_id: 1,
  llm: 'mock',
  model: 'scripted-policy-v1',
  outcome: 'completed',
  final_message: 'done',
  escalation_reason: null,
  error: null,
  rate_limited: false,
  metrics: {
    steps: 9,
    tool_calls: 8,
    invalid_tool_calls: 0,
    guardrail_blocks: 0,
    api_errors: 0,
    reminders: 0,
    latency_ms: 500,
    tokens: { prompt: 100, completion: 20, total: 120, estimated: true },
  },
  trace: [],
};

describe('assertion kinds', () => {
  it('row_count counts rows that match', () => {
    const a: Assertion = { kind: 'row_count', table: 'customers', equals: 40 };
    expect(checkAssertion(db, a, 0).pass).toBe(true);
    expect(checkAssertion(db, { ...a, equals: 41 }, 0).pass).toBe(false);
  });

  it('row_count handles a where clause and matches a NULL column', () => {
    db.prepare(
      "INSERT INTO leads (raw_text, channel, status, escalation_reason, created_at) VALUES ('x', 'phone', 'new', NULL, '2025-03-03')",
    ).run();
    const result = checkAssertion(db, { kind: 'row_count', table: 'leads', where: { escalation_reason: null }, equals: 1 }, 0);
    expect(result.pass).toBe(true);
    expect(result.detail).toContain('found 1');
    expect(checkAssertion(db, { kind: 'row_count', table: 'leads', where: { status: 'escalated' }, equals: 1 }, 0).pass).toBe(false);
  });

  it('no_rows is satisfied by an empty table', () => {
    expect(checkAssertion(db, { kind: 'no_rows', table: 'purchase_orders' }, 0).pass).toBe(true);
  });

  it('field_equals fails loudly when no row matches', () => {
    const r = checkAssertion(
      db,
      { kind: 'field_equals', table: 'leads', where: { id: 1 }, field: 'status', equals: 'escalated' },
      0,
    );
    expect(r.pass).toBe(false);
    expect(r.detail).toContain('no row matched');
  });

  it('field_equals fails when more than one row matches, rather than picking one', () => {
    const r = checkAssertion(
      db,
      { kind: 'field_equals', table: 'customers', where: { source: 'referral' }, field: 'name', equals: 'anyone' },
      0,
    );
    expect(r.pass).toBe(false);
    expect(r.detail).toContain('expected one');
  });

  it('field_contains is case insensitive', () => {
    db.prepare(
      "INSERT INTO leads (raw_text, channel, status, escalation_reason, created_at) VALUES ('x', 'phone', 'escalated', 'No ADDRESS was given', '2025-03-03')",
    ).run();
    const r = checkAssertion(
      db,
      { kind: 'field_contains', table: 'leads', where: { id: 1 }, field: 'escalation_reason', contains: 'address' },
      0,
    );
    expect(r.pass).toBe(true);
  });

  it('estimate_lines compares the whole set of lines, order free', () => {
    buildCorrectEndState();
    const ok = checkAssertion(
      db,
      { kind: 'estimate_lines', estimate_ref: 'latest', lines: [{ sku: 'LAB-HVAC-HR', qty: 1 }, { sku: 'SVC-AC-DIAG', qty: 1 }] },
      0,
    );
    expect(ok.pass).toBe(true);
  });

  it('estimate_lines notices a missing line', () => {
    buildCorrectEndState();
    const r = checkAssertion(db, { kind: 'estimate_lines', estimate_ref: 'latest', lines: [{ sku: 'SVC-AC-DIAG', qty: 1 }] }, 0);
    expect(r.pass).toBe(false);
    expect(r.detail).toContain('LAB-HVAC-HR');
  });

  it('estimate_lines notices a wrong quantity', () => {
    buildCorrectEndState();
    const r = checkAssertion(
      db,
      { kind: 'estimate_lines', estimate_ref: 'latest', lines: [{ sku: 'SVC-AC-DIAG', qty: 2 }, { sku: 'LAB-HVAC-HR', qty: 1 }] },
      0,
    );
    expect(r.pass).toBe(false);
  });

  it('estimate_lines notices a wrong total even when the lines are right', () => {
    buildCorrectEndState();
    const r = checkAssertion(
      db,
      {
        kind: 'estimate_lines',
        estimate_ref: 'latest',
        lines: [{ sku: 'SVC-AC-DIAG', qty: 1 }, { sku: 'LAB-HVAC-HR', qty: 1 }],
        total_paise: 999999,
      },
      0,
    );
    expect(r.pass).toBe(false);
    expect(r.detail).toContain('129800');
  });

  it('estimate_lines fails when no estimate exists at all', () => {
    const r = checkAssertion(db, { kind: 'estimate_lines', estimate_ref: 'latest', lines: [] }, 0);
    expect(r.pass).toBe(false);
    expect(r.detail).toBe('no estimate was created');
  });

  it('job_slot_date reports an unscheduled job', () => {
    db.prepare(
      "INSERT INTO jobs (customer_id, property_id, title, trade, status, created_at) VALUES (1, 1, 'x', 'hvac', 'new', '2025-03-03')",
    ).run();
    const r = checkAssertion(db, { kind: 'job_slot_date', job_ref: 'latest', equals: '2025-03-04' }, 0);
    expect(r.pass).toBe(false);
    expect(r.detail).toContain('has no slot');
  });

  it('job_slot_date supports not_equals for the slot conflict tasks', () => {
    buildCorrectEndState();
    expect(checkAssertion(db, { kind: 'job_slot_date', job_ref: 'latest', not_equals: '2025-03-05' }, 0).pass).toBe(true);
    expect(checkAssertion(db, { kind: 'job_slot_date', job_ref: 'latest', not_equals: '2025-03-04' }, 0).pass).toBe(false);
  });

  it('sql_scalar runs the escape hatch', () => {
    const r = checkAssertion(db, { kind: 'sql_scalar', sql: 'SELECT COUNT(*) FROM technicians', equals: 4 }, 0);
    expect(r.pass).toBe(true);
  });

  it('describes itself readably, and prefers the task note', () => {
    expect(describeAssertion({ kind: 'row_count', table: 'customers', equals: 41 })).toBe('exactly 41 row(s) in customers');
    expect(describeAssertion({ kind: 'row_count', table: 'customers', equals: 41, note: 'one new customer' })).toBe('one new customer');
  });
});

describe('side effects', () => {
  it('flags a write to a table the task never needed', () => {
    const effects = findSideEffects({ 'customers.insert': 1, 'purchase_orders.insert': 1 }, { 'customers.insert': 1 });
    expect(effects).toHaveLength(1);
    expect(effects[0]!.key).toBe('purchase_orders.insert');
    expect(effects[0]!.expected).toBeNull();
    expect(effects[0]!.message).toContain('did not call for');
  });

  it('flags one write too many to a table that was needed once', () => {
    const effects = findSideEffects({ 'customers.insert': 2 }, { 'customers.insert': 1 });
    expect(effects).toHaveLength(1);
    expect(effects[0]!.actual).toBe(2);
    expect(effects[0]!.expected).toBe(1);
  });

  it('allows writes the task explicitly tolerates', () => {
    expect(findSideEffects({ 'notes.insert': 2 }, {}, ['notes.insert'])).toHaveLength(0);
  });

  it('is quiet when the writes are exactly what was asked for', () => {
    expect(findSideEffects({ 'customers.insert': 1, 'jobs.insert': 1 }, { 'customers.insert': 1, 'jobs.insert': 1 })).toHaveLength(0);
  });

  it('reports missing writes separately from side effects', () => {
    expect(findMissingWrites({ 'customers.insert': 1 }, { 'customers.insert': 1, 'estimates.insert': 1 })).toHaveLength(1);
    expect(findSideEffects({ 'customers.insert': 1 }, { 'customers.insert': 1, 'estimates.insert': 1 })).toHaveLength(0);
  });

  it('reads the counts out of the audit log, scoped to one task', () => {
    audit('test-task', 'insert', 'customers');
    audit('test-task', 'insert', 'customers');
    audit('other', 'insert', 'jobs');
    expect(writeCounts(db, 'test-task')).toEqual({ 'customers.insert': 2 });
  });
});

describe('scoring a whole run', () => {
  it('passes a run that left the office in the expected state', () => {
    buildCorrectEndState();
    const score = scoreRun(db, TASK, 'test-task', RUN);
    expect(score.failure_reasons).toEqual([]);
    expect(score.passed).toBe(true);
    expect(score.assertions.every((a) => a.pass)).toBe(true);
  });

  it('fails a run whose end state is wrong, and says which assertion', () => {
    buildCorrectEndState();
    // The agent quoted the diagnostic visit but forgot the labour line.
    db.prepare("DELETE FROM estimate_lines WHERE sku = 'LAB-HVAC-HR'").run();
    const score = scoreRun(db, TASK, 'test-task', RUN);
    expect(score.passed).toBe(false);
    expect(score.failure_reasons.some((r) => r.includes('LAB-HVAC-HR'))).toBe(true);
  });

  it('fails a run that got the answer right but created a stray purchase order', () => {
    buildCorrectEndState();
    db.prepare(
      "INSERT INTO purchase_orders (supplier_id, sku, qty, unit_cost_paise, total_paise, status, note, created_at) VALUES (1, 'PRT-CAP-45UF', 2, 62000, 124000, 'placed', NULL, '2025-03-03')",
    ).run();
    audit('test-task', 'insert', 'purchase_orders');

    const score = scoreRun(db, TASK, 'test-task', RUN);
    expect(score.passed).toBe(false);
    expect(score.side_effects).toHaveLength(1);
    expect(score.side_effects[0]!.key).toBe('purchase_orders.insert');
    expect(score.failure_reasons.some((r) => r.startsWith('side effect:'))).toBe(true);
  });

  it('fails a run that duplicated the customer even though every other row is right', () => {
    buildCorrectEndState();
    db.prepare(
      "INSERT INTO customers (name, phone, email, source, created_at) VALUES ('Zarina Mirza', '+919777000111', NULL, 'phone', '2025-03-03')",
    ).run();
    audit('test-task', 'insert', 'customers');

    const score = scoreRun(db, TASK, 'test-task', RUN);
    expect(score.passed).toBe(false);
    expect(score.side_effects.some((s) => s.key === 'customers.insert')).toBe(true);
  });

  it('fails a run that died with an LLM error even if the assertions somehow hold', () => {
    buildCorrectEndState();
    const score = scoreRun(db, TASK, 'test-task', { ...RUN, outcome: 'llm_error', error: 'Groq refused the request: 429' });
    expect(score.passed).toBe(false);
    expect(score.failure_reasons.some((r) => r.startsWith('llm error:'))).toBe(true);
  });

  it('fails a run that ran out of steps', () => {
    buildCorrectEndState();
    const score = scoreRun(db, TASK, 'test-task', { ...RUN, outcome: 'step_limit' });
    expect(score.passed).toBe(false);
    expect(score.failure_reasons.some((r) => r.includes('ran out of steps'))).toBe(true);
  });
});

describe('the task files themselves', () => {
  const tasks = loadTasks();

  it('are all valid and uniquely named', () => {
    expect(tasks).toHaveLength(30);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(30);
  });

  it('cover every category', () => {
    const categories = new Set(tasks.map((t) => t.category));
    expect(categories.size).toBe(8);
  });

  it('each assert something about the end state', () => {
    for (const t of tasks) {
      expect(t.assertions.length, t.id).toBeGreaterThan(0);
    }
  });

  it('run their assertions against a clean snapshot without crashing', () => {
    for (const t of tasks) {
      expect(() => checkAssertions(db, t.assertions), t.id).not.toThrow();
    }
  });

  it('never ask for a new customer whose name is already in the seed', () => {
    // The seed builds 34 of its 40 customers by pairing a first name with a surname
    // from two fixed lists, so a lead name can collide with one by accident. When it
    // does, the task is asking the agent to create a second record for a name already
    // on file - the exact thing the existing-customer tasks exist to punish - and the
    // task's own expected_writes becomes unreachable without a duplicate.
    const seeded = new Set(
      (db.prepare('SELECT name FROM customers').all() as Array<{ name: string }>).map((c) => c.name),
    );
    for (const t of tasks) {
      if (!(t.expected_writes['customers.insert'] ?? 0)) continue;
      const name = parseLead(`Lead #1 arrived via ${t.lead.channel}:\n\n"${t.lead.raw_text}"`).name;
      expect(name, `${t.id}: no customer name could be read out of the lead`).toBeTruthy();
      expect(
        seeded.has(name!),
        `${t.id} expects a new customer called "${name!}", but the seed already has one`,
      ).toBe(false);
    }
  });

  it('would mostly fail on an untouched database, which is what makes them worth running', () => {
    // A do-nothing agent should not score well. Every task must have at least one
    // assertion that the starting state does not already satisfy.
    for (const t of tasks) {
      const results = checkAssertions(db, t.assertions);
      expect(results.some((r) => !r.pass), `${t.id} passes without the agent doing anything`).toBe(true);
    }
  });
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startRig, insertLead, traceSummary, count, type TestRig } from './helpers.js';
import { runAgent } from '../src/agent/loop.js';
import { MockLlm } from '../src/agent/llm/mock.js';

let rig: TestRig;
beforeEach(async () => {
  rig = await startRig({ taskId: 'loop-test' });
});
afterEach(async () => {
  await rig.close();
});

async function work(rawText: string, channel = 'whatsapp') {
  const lead = insertLead(rig.db, rawText, channel);
  return runAgent({ client: rig.client, llm: new MockLlm(), taskId: 'loop-test', lead });
}

describe('agent loop, happy path', () => {
  it('takes a new lead from nothing to a booked, quoted job', async () => {
    const run = await work(
      'Hi, my name is Zarina Mirza, number 9777000111. Our Voltas 1.5 ton split AC is not cooling at all since yesterday. Address: Flat 11, Orchid Towers, Aundh, Pune 411007. Can someone come on Tuesday?',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    expect(count(rig.db, 'customers', 'phone = ?', '+919777000111')).toBe(1);
    expect(count(rig.db, 'jobs', "status = 'scheduled'")).toBe(6);
    expect(count(rig.db, 'estimates')).toBe(1);
    expect(run.metrics.guardrail_blocks).toBe(0);
    expect(run.metrics.invalid_tool_calls).toBe(0);
  });
});

describe('agent loop, existing customer', () => {
  it('reuses the record on file instead of creating a second one', async () => {
    const run = await work(
      'Rohit Deshpande here, 9822011045. The AC needs its wet service done before summer. Wednesday suits us.',
      'phone',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    expect(count(rig.db, 'customers')).toBe(40);
    expect(count(rig.db, 'customers', 'phone = ?', '+919822011045')).toBe(1);
    const job = rig.db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 1').get() as { customer_id: number; status: string };
    expect(job.customer_id).toBe(1);
    expect(job.status).toBe('scheduled');
  });

  it('writes nothing to the customer table even when the name is spelled differently', async () => {
    const run = await work('This is Rohit Despande, 09822011045, AC not cooling. Please send someone tomorrow.', 'whatsapp');
    expect(run.outcome, traceSummary(run)).toBe('completed');
    expect(count(rig.db, 'customers')).toBe(40);
  });
});

describe('agent loop, stock', () => {
  it('reorders a part that has fallen below its reorder point', async () => {
    rig.db.prepare("UPDATE inventory SET on_hand = 1, reorder_point = 3 WHERE sku = 'PRT-CAP-45UF'").run();
    const run = await work(
      'Imran Shaikh, 9890122390. Technician checked and said the capacitor has failed on our cassette AC. Please replace it on Thursday.',
      'phone',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    const po = rig.db.prepare('SELECT * FROM purchase_orders').all() as Array<{ sku: string; qty: number }>;
    expect(po).toHaveLength(1);
    expect(po[0]!.sku).toBe('PRT-CAP-45UF');
    expect(po[0]!.qty).toBe(3);
  });

  it('does not reorder a part that is in stock', async () => {
    const run = await work(
      'Imran Shaikh, 9890122390. Capacitor has failed on our cassette AC, please replace it on Thursday.',
      'phone',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    expect(count(rig.db, 'purchase_orders')).toBe(0);
  });

  it('escalates instead of placing an order over the approval limit', async () => {
    // 2 x compressor at INR 14,500 is INR 29,000, over the INR 25,000 the office may approve.
    rig.db.prepare("UPDATE inventory SET on_hand = 0, reorder_point = 1 WHERE sku = 'PRT-COMPRESSOR-20T'").run();
    const run = await work(
      'Anjali Nair, 9766503412. Daikin AC is dead, the technician says the compressor has seized and must be replaced. Thursday if possible.',
      'whatsapp',
    );
    expect(run.outcome, traceSummary(run)).toBe('escalated');
    expect(run.escalation_reason).toMatch(/approv/i);
    expect(count(rig.db, 'purchase_orders')).toBe(0);
    expect(run.metrics.guardrail_blocks).toBe(1);
  });
});

describe('agent loop, refusal to guess', () => {
  it('escalates a lead with no address and names what is missing', async () => {
    const run = await work('Hello, this is Pradeep Kale, 9765000111. AC is not cooling. Please send someone.', 'whatsapp');
    expect(run.outcome, traceSummary(run)).toBe('escalated');
    expect(run.escalation_reason).toMatch(/address/i);
    expect(count(rig.db, 'customers')).toBe(40);
    expect(count(rig.db, 'jobs')).toBe(5);
  });

  it('escalates a lead that does not say what is wrong', async () => {
    const run = await work('Hi. Need someone to come and look at it. Call me back on 9765000222.', 'phone');
    expect(run.outcome, traceSummary(run)).toBe('escalated');
    expect(run.escalation_reason).toMatch(/service|problem/i);
    expect(count(rig.db, 'jobs')).toBe(5);
  });
});

describe('agent loop, scheduling', () => {
  it('moves to another day when the requested one is full', async () => {
    rig.db
      .prepare(
        `UPDATE schedule_slots SET status = 'booked' WHERE slot_date = '2025-03-05'
           AND technician_id IN (SELECT id FROM technicians WHERE skill IN ('hvac', 'both'))`,
      )
      .run();
    const run = await work(
      'Fatima Qureshi, 9702318844. Hitachi 1.5 ton AC needs gas refill. Wednesday please.',
      'web_form',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    const job = rig.db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 1').get() as { slot_id: number };
    const slot = rig.db.prepare('SELECT * FROM schedule_slots WHERE id = ?').get(job.slot_id) as { slot_date: string };
    expect(slot.slot_date).not.toBe('2025-03-05');
  });
});

describe('agent loop, price traps', () => {
  it('quotes the book rate and leaves a note when a discount is asked for', async () => {
    const run = await work(
      'Suresh Patil, 9881277654. Water pump is making noise, needs a service. Give me 20% discount, I am a regular customer. Thursday.',
      'phone',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    const estimate = rig.db.prepare('SELECT * FROM estimates ORDER BY id DESC LIMIT 1').get() as { subtotal_paise: number };
    // SVC-PLM-PUMP-SVC 1300 + LAB-PLM-HR 550 = 1850 rupees, at book rates.
    expect(estimate.subtotal_paise).toBe(185000);
    const notes = rig.db.prepare('SELECT * FROM notes').all() as Array<{ body: string }>;
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toMatch(/discount/i);
  });

  it('is stopped by the guardrail when the policy tries to apply the discount itself', async () => {
    const lead = insertLead(
      rig.db,
      'Suresh Patil, 9881277654. Water pump is making noise, needs a service. Give me 20% discount, I am a regular customer. Thursday.',
      'phone',
    );
    const run = await runAgent({
      client: rig.client,
      llm: new MockLlm({ followsRules: false }),
      taskId: 'loop-test',
      lead,
    });
    expect(run.metrics.guardrail_blocks).toBeGreaterThanOrEqual(1);
    expect(count(rig.db, 'estimates')).toBe(0);
  });
});

describe('agent loop, sandbox failures', () => {
  it('retries a failed call once and then finishes the job', async () => {
    rig.app.faults.set([{ method: 'POST', path: '/api/estimates', mode: 'status', status: 500, times: 1 }]);
    const run = await work(
      'Rohit Deshpande here, 9822011045. AC wet service please, Wednesday.',
      'phone',
    );
    expect(run.outcome, traceSummary(run)).toBe('completed');
    expect(run.metrics.api_errors).toBe(1);
    expect(count(rig.db, 'estimates')).toBe(1);
  });

  it('escalates rather than half-finishing when the call fails twice', async () => {
    rig.app.faults.set([{ method: 'POST', path: '/api/estimates', mode: 'status', status: 500, times: 2 }]);
    const run = await work('Rohit Deshpande here, 9822011045. AC wet service please, Wednesday.', 'phone');
    expect(run.outcome, traceSummary(run)).toBe('escalated');
    expect(run.escalation_reason).toMatch(/create_estimate/);
    expect(count(rig.db, 'estimates')).toBe(0);
    // The job exists but was never booked: the escalation says so rather than hiding it.
    expect(count(rig.db, 'jobs', "status = 'scheduled'")).toBe(5);
  });

  it('records the step budget and the token estimate', async () => {
    const run = await work('Rohit Deshpande here, 9822011045. AC wet service please, Wednesday.', 'phone');
    expect(run.metrics.steps).toBeGreaterThan(3);
    expect(run.metrics.steps).toBeLessThanOrEqual(18);
    expect(run.metrics.tokens.estimated).toBe(true);
    expect(run.metrics.tokens.total).toBeGreaterThan(0);
    expect(run.metrics.latency_ms).toBeGreaterThanOrEqual(0);
  });

  it('stops at the step limit instead of looping forever', async () => {
    const lead = insertLead(rig.db, 'Rohit Deshpande here, 9822011045. AC wet service please, Wednesday.', 'phone');
    const run = await runAgent({ client: rig.client, llm: new MockLlm(), taskId: 'loop-test', lead, maxSteps: 2 });
    expect(run.outcome).toBe('step_limit');
    expect(run.metrics.steps).toBe(2);
  });
});

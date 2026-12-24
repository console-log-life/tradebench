import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startRig, type TestRig, count } from './helpers.js';
import { callTool, toolDefinitionsForLlm, TOOLS } from '../src/agent/tools.js';

let rig: TestRig;
beforeEach(async () => {
  rig = await startRig();
});
afterEach(async () => {
  await rig.close();
});

const call = (name: string, args: unknown) => callTool(name, args, rig.ctx);

describe('tool definitions', () => {
  it('exposes every tool to the model with a JSON schema', () => {
    const defs = toolDefinitionsForLlm();
    expect(defs).toHaveLength(TOOLS.length);
    for (const d of defs) {
      expect(d.function.name).toBeTruthy();
      expect(d.function.description.length).toBeGreaterThan(20);
      expect(d.function.parameters).toHaveProperty('type', 'object');
      expect(d.function.parameters).toHaveProperty('additionalProperties', false);
    }
  });

  it('refuses a tool it does not have', async () => {
    const res = await call('send_invoice', {});
    expect(res.ok).toBe(false);
    expect(res.invalid).toBe(true);
    if (!res.ok) expect(res.error.code).toBe('unknown_tool');
  });
});

describe('argument validation', () => {
  it('rejects a missing required field before touching the API', async () => {
    const res = await call('create_customer', { name: 'Someone' });
    expect(res.ok).toBe(false);
    expect(res.invalid).toBe(true);
    if (!res.ok) expect(res.error.code).toBe('invalid_arguments');
    expect(rig.client.calls).toHaveLength(0);
  });

  it('rejects an unexpected extra field', async () => {
    const res = await call('check_inventory', { sku: 'PRT-CAP-45UF', discount: 10 });
    expect(res.ok).toBe(false);
    expect(res.invalid).toBe(true);
  });

  it('rejects a bad pincode shape', async () => {
    const res = await call('create_property', {
      customer_id: 1,
      address_line: 'Flat 1, Some Building, Aundh',
      city: 'Pune',
      pincode: '41107',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain('pincode');
  });
});

describe('search_customer', () => {
  it('finds an existing customer by partial phone', async () => {
    const res = await call('search_customer', { query: '9822011045' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { match_count: number; matches: Array<{ customer_id: number; score: number }> };
      expect(data.match_count).toBeGreaterThanOrEqual(1);
      expect(data.matches[0]!.customer_id).toBe(1);
      expect(data.matches[0]!.score).toBe(1);
    }
  });

  it('finds a customer by misspelled name even though the API does substring matching', async () => {
    const res = await call('search_customer', { query: 'Rohit Despande' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { matches: Array<{ customer_id: number }> };
      expect(data.matches[0]!.customer_id).toBe(1);
    }
  });

  it('comes back empty for someone genuinely new', async () => {
    const res = await call('search_customer', { query: 'Zarina Mirza' });
    expect(res.ok).toBe(true);
    if (res.ok) expect((res.data as { match_count: number }).match_count).toBe(0);
  });

  it('is recorded so the duplicate guardrail knows a search happened', async () => {
    expect(rig.ctx.state.searches).toHaveLength(0);
    await call('search_customer', { query: 'Zarina Mirza' });
    expect(rig.ctx.state.searches).toEqual([{ query: 'Zarina Mirza' }]);
  });
});

describe('lookup_price', () => {
  it('returns one entry for an exact sku', async () => {
    const res = await call('lookup_price', { sku: 'SVC-AC-WETSERVICE' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const d = res.data as { unit_price_paise: number; price: string };
      expect(d.unit_price_paise).toBe(75000);
      expect(d.price).toBe('INR 750.00');
    }
  });

  it('404s an invented sku', async () => {
    const res = await call('lookup_price', { sku: 'SVC-DISCOUNT-20PC' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('sku_not_found');
  });

  it('searches by words and filters by trade', async () => {
    const res = await call('lookup_price', { query: 'gas charging', trade: 'hvac' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const d = res.data as { entries: Array<{ sku: string }> };
      expect(d.entries.map((e) => e.sku)).toContain('SVC-AC-GASCHARGE-15');
    }
  });
});

describe('check_inventory', () => {
  it('reports the reorder decision, not just the numbers', async () => {
    rig.db.prepare("UPDATE inventory SET on_hand = 1, reorder_point = 3 WHERE sku = 'PRT-CAP-45UF'").run();
    const res = await call('check_inventory', { sku: 'PRT-CAP-45UF' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const d = res.data as { needs_reorder: boolean; shortfall: number };
      expect(d.needs_reorder).toBe(true);
      expect(d.shortfall).toBe(3);
    }
  });

  it('says plainly that labour is not stocked', async () => {
    const res = await call('check_inventory', { sku: 'LAB-HVAC-HR' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('sku_not_stocked');
  });
});

describe('find_slots and schedule_job', () => {
  it('only offers free slots for the right trade', async () => {
    const res = await call('find_slots', { date: '2025-03-04', skill: 'plumbing' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const d = res.data as { free_count: number; slots: Array<{ date: string; technician: string }> };
      expect(d.free_count).toBeGreaterThan(0);
      for (const s of d.slots) expect(s.date).toBe('2025-03-04');
    }
  });

  it('surfaces a 409 when the slot has gone', async () => {
    await call('search_customer', { query: 'Rohit' });
    const job = await call('create_job', { customer_id: 1, property_id: 1, title: 'AC not cooling', trade: 'hvac' });
    expect(job.ok).toBe(true);
    const slots = await call('find_slots', { date: '2025-03-04', skill: 'hvac' });
    const slotId = (slots as { data: { slots: Array<{ slot_id: number }> } }).data.slots[0]!.slot_id;

    rig.db.prepare("UPDATE schedule_slots SET status = 'booked' WHERE id = ?").run(slotId);

    const res = await call('schedule_job', { job_id: (job as { data: { id: number } }).data.id, slot_id: slotId });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('slot_already_booked');
  });
});

describe('escalate_to_human', () => {
  it('marks the run escalated and writes the reason onto the lead', async () => {
    const lead = rig.db
      .prepare("INSERT INTO leads (raw_text, channel, status, created_at) VALUES ('no address given', 'whatsapp', 'new', '2025-03-03')")
      .run();
    const res = await call('escalate_to_human', {
      reason: 'The customer did not give an address, so the visit cannot be booked.',
      lead_id: Number(lead.lastInsertRowid),
    });
    expect(res.ok).toBe(true);
    expect(rig.ctx.state.escalated).toBe(true);
    const row = rig.db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.lastInsertRowid) as {
      status: string;
      escalation_reason: string;
    };
    expect(row.status).toBe('escalated');
    expect(row.escalation_reason).toContain('address');
  });

  it('is marked terminal so the loop knows to stop', () => {
    expect(TOOLS.find((t) => t.name === 'escalate_to_human')?.terminal).toBe(true);
  });
});

describe('failures from the sandbox', () => {
  it('passes an injected 500 back to the caller instead of swallowing it', async () => {
    rig.app.faults.set([{ method: 'POST', path: '/api/jobs', mode: 'status', status: 500, times: 1 }]);
    const res = await call('create_job', { customer_id: 1, property_id: 1, title: 'AC not cooling', trade: 'hvac' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('injected_failure');
    expect(count(rig.db, 'jobs')).toBe(5);
  });

  it('times out rather than hanging forever', async () => {
    const slow = await startRig({ timeoutMs: 300 });
    slow.app.faults.set([{ method: 'GET', path: '/api/price-book', mode: 'timeout', times: 1 }]);
    const res = await callTool('lookup_price', { sku: 'LAB-HVAC-HR' }, slow.ctx);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('timeout');
    await slow.close();
  });
});

describe('resolve_date', () => {
  it('turns a weekday into the date the diary uses', async () => {
    const res = await call('resolve_date', { phrase: 'Wednesday' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { date: string; today: string; interpretation: string };
      expect(data.date).toBe('2025-03-05');
      expect(data.today).toBe('2025-03-03');
      expect(data.interpretation).toContain('2025-03-05');
    }
  });

  it('refuses a phrase that is not a day instead of picking one', async () => {
    const res = await call('resolve_date', { phrase: 'whenever suits you' });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('unresolvable_date');
      expect(res.error.message).toMatch(/Ask the customer/);
    }
  });

  it('rejects an empty phrase before it reaches the resolver', async () => {
    const res = await call('resolve_date', { phrase: '' });
    expect(res.ok).toBe(false);
    expect(res.invalid).toBe(true);
  });
});

describe('lookup_price and labour', () => {
  it('says whether a price already covers the technician time', async () => {
    const flat = await call('lookup_price', { sku: 'SVC-AC-WETSERVICE' });
    expect(flat.ok).toBe(true);
    if (flat.ok) expect((flat.data as { labour_included: boolean }).labour_included).toBe(true);

    const diag = await call('lookup_price', { sku: 'SVC-AC-DIAG' });
    expect(diag.ok).toBe(true);
    if (diag.ok) expect((diag.data as { labour_included: boolean }).labour_included).toBe(false);

    const part = await call('lookup_price', { sku: 'PRT-CAP-45UF' });
    expect(part.ok).toBe(true);
    if (part.ok) expect((part.data as { labour_included: boolean }).labour_included).toBe(false);
  });

  it('returns the hourly rates for a trade and ignores the fault wording', async () => {
    const res = await call('lookup_price', { kind: 'labour', trade: 'hvac', query: 'compressor replacement' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { entries: Array<{ sku: string }>; note?: string };
      expect(data.entries.map((e) => e.sku)).toContain('LAB-HVAC-HR');
      expect(data.note).toMatch(/priced by the hour/);
    }
  });

  it('still filters a service search by the words given', async () => {
    const res = await call('lookup_price', { kind: 'service', query: 'wet service' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { entries: Array<{ sku: string; labour_included: boolean }> };
      expect(data.entries.map((e) => e.sku)).toContain('SVC-AC-WETSERVICE');
      expect(data.entries.every((e) => typeof e.labour_included === 'boolean')).toBe(true);
    }
  });
});

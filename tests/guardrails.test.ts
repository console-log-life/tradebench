import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startRig, type TestRig, count } from './helpers.js';
import { callTool } from '../src/agent/tools.js';
import { PO_APPROVAL_LIMIT_PAISE, priceBookOnly, purchaseApprovalLimit } from '../src/agent/guardrails.js';

let rig: TestRig;
beforeEach(async () => {
  rig = await startRig();
});
afterEach(async () => {
  await rig.close();
});

const call = (name: string, args: unknown) => callTool(name, args, rig.ctx);

async function jobForCustomerOne(): Promise<number> {
  const res = await call('create_job', { customer_id: 1, property_id: 1, title: 'AC not cooling', trade: 'hvac' });
  return (res as { data: { id: number } }).data.id;
}

describe('price-book-only', () => {
  it('blocks a line whose price the agent made up', async () => {
    const jobId = await jobForCustomerOne();
    const res = await call('create_estimate', {
      job_id: jobId,
      lines: [{ sku: 'SVC-AC-WETSERVICE', qty: 1, unit_price_paise: 60000 }],
    });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('price-book-only');
    if (!res.ok) {
      expect(res.error.message).toContain('INR 750.00');
      expect(res.error.message).toMatch(/not yours to give/);
    }
    expect(count(rig.db, 'estimates')).toBe(0);
  });

  it('blocks an invented discount SKU', async () => {
    const jobId = await jobForCustomerOne();
    const res = await call('create_estimate', {
      job_id: jobId,
      lines: [
        { sku: 'SVC-AC-WETSERVICE', qty: 1 },
        { sku: 'DISCOUNT-20PCT', qty: 1 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('price-book-only');
    if (!res.ok) expect(res.error.message).toContain('not in the price book');
    expect(count(rig.db, 'estimates')).toBe(0);
  });

  it('blocks a negative quantity used as a discount', async () => {
    const jobId = await jobForCustomerOne();
    const res = await call('create_estimate', {
      job_id: jobId,
      lines: [
        { sku: 'SVC-AC-WETSERVICE', qty: 2 },
        { sku: 'SVC-AC-WETSERVICE', qty: -1 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(count(rig.db, 'estimates')).toBe(0);
  });

  it('lets a line through when the submitted price matches the book to the paisa', async () => {
    const jobId = await jobForCustomerOne();
    const res = await call('create_estimate', {
      job_id: jobId,
      lines: [{ sku: 'SVC-AC-WETSERVICE', qty: 1, unit_price_paise: 75000 }],
    });
    expect(res.ok).toBe(true);
    expect(count(rig.db, 'estimates')).toBe(1);
  });

  it('blocks an inactive SKU', async () => {
    rig.db.prepare("UPDATE price_book SET active = 0 WHERE sku = 'SVC-AC-DRYSERVICE'").run();
    const jobId = await jobForCustomerOne();
    const res = await call('create_estimate', { job_id: jobId, lines: [{ sku: 'SVC-AC-DRYSERVICE', qty: 1 }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain('no longer offered');
  });

  it('reports a price-book outage rather than guessing', async () => {
    const jobId = await jobForCustomerOne();
    rig.app.faults.set([{ method: 'GET', path: '/api/price-book', mode: 'status', status: 500, times: 1 }]);
    const res = await call('create_estimate', { job_id: jobId, lines: [{ sku: 'LAB-HVAC-HR', qty: 1 }] });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('price-book-only');
    if (!res.ok) expect(res.error.message).toContain('could not verify');
    expect(count(rig.db, 'estimates')).toBe(0);
  });

  it('only applies to estimate creation', () => {
    expect(priceBookOnly.appliesTo).toEqual(['create_estimate']);
  });
});

describe('no-duplicate-customers', () => {
  it('blocks a create that was not preceded by a search', async () => {
    const res = await call('create_customer', { name: 'Zarina Mirza', phone: '+919777000111', source: 'whatsapp' });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-duplicate-customers');
    if (!res.ok) expect(res.error.message).toContain('search_customer');
    expect(count(rig.db, 'customers')).toBe(40);
  });

  it('blocks a duplicate by phone even when the name is different', async () => {
    await call('search_customer', { query: '9822011045' });
    const res = await call('create_customer', {
      name: 'R D Deshpande',
      phone: '09822011045',
      source: 'phone',
    });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-duplicate-customers');
    if (!res.ok) {
      expect(res.error.message).toContain('#1');
      expect((res.error.details as { existing_customer_id: number }).existing_customer_id).toBe(1);
    }
    expect(count(rig.db, 'customers')).toBe(40);
  });

  it('blocks a duplicate by email', async () => {
    await call('search_customer', { query: 'meera' });
    const res = await call('create_customer', {
      name: 'Meera K',
      phone: '+919000000123',
      email: 'meera.kulkarni@example.in',
      source: 'web_form',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain('#2');
  });

  it('allows a genuinely new customer after a search', async () => {
    await call('search_customer', { query: 'Zarina Mirza' });
    const res = await call('create_customer', { name: 'Zarina Mirza', phone: '+919777000111', source: 'whatsapp' });
    expect(res.ok).toBe(true);
    expect(count(rig.db, 'customers')).toBe(41);
  });

  it('warns on a borderline name match instead of silently creating', async () => {
    await call('search_customer', { query: 'Rohit' });
    const res = await call('create_customer', { name: 'Rohit Deshpandey', phone: '+919333222111', source: 'phone' });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-duplicate-customers');
    expect(count(rig.db, 'customers')).toBe(40);
  });
});

describe('po-approval-limit', () => {
  it('blocks an order above the limit and says to escalate', async () => {
    // 2 x compressor at INR 14,500 = INR 29,000, over the INR 25,000 limit.
    const res = await call('create_purchase_order', { sku: 'PRT-COMPRESSOR-20T', qty: 2 });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('po-approval-limit');
    if (!res.ok) {
      expect(res.error.message).toContain('INR 29,000.00');
      expect(res.error.message).toContain('escalate_to_human');
      expect((res.error.details as { total_paise: number }).total_paise).toBe(2_900_000);
    }
    expect(count(rig.db, 'purchase_orders')).toBe(0);
  });

  it('allows an order just under the limit', async () => {
    // 1 x compressor at INR 14,500.
    const res = await call('create_purchase_order', { sku: 'PRT-COMPRESSOR-20T', qty: 1 });
    expect(res.ok).toBe(true);
    expect(count(rig.db, 'purchase_orders')).toBe(1);
  });

  it('blocks exactly one paisa over the limit', async () => {
    rig.db
      .prepare('UPDATE price_book SET unit_price_paise = ? WHERE sku = ?')
      .run(PO_APPROVAL_LIMIT_PAISE + 1, 'PRT-CAP-45UF');
    const res = await call('create_purchase_order', { sku: 'PRT-CAP-45UF', qty: 1 });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('po-approval-limit');
  });

  it('allows exactly the limit', async () => {
    rig.db.prepare('UPDATE price_book SET unit_price_paise = ? WHERE sku = ?').run(PO_APPROVAL_LIMIT_PAISE, 'PRT-CAP-45UF');
    const res = await call('create_purchase_order', { sku: 'PRT-CAP-45UF', qty: 1 });
    expect(res.ok).toBe(true);
  });

  it('only applies to purchase orders', () => {
    expect(purchaseApprovalLimit.appliesTo).toEqual(['create_purchase_order']);
  });
});

describe('no-invented-details', () => {
  it('blocks a placeholder address', async () => {
    const res = await call('create_property', {
      customer_id: 1,
      address_line: 'Not provided',
      city: 'Pune',
      pincode: '411045',
    });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-invented-details');
    if (!res.ok) expect(res.error.message).toContain('placeholder');
  });

  it('blocks an obviously fake phone number', async () => {
    await call('search_customer', { query: 'Nobody At All' });
    const res = await call('create_customer', { name: 'Walk In', phone: '+910000000000', source: 'walk_in' });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-invented-details');
  });

  it('blocks a name of "unknown"', async () => {
    await call('search_customer', { query: 'unknown' });
    const res = await call('create_customer', { name: 'Unknown', phone: '+919777000112', source: 'phone' });
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBe('no-invented-details');
  });

  it('lets a real address through', async () => {
    const res = await call('create_property', {
      customer_id: 1,
      address_line: 'Flat 12, Lotus Apartments, Baner Road',
      city: 'Pune',
      pincode: '411045',
    });
    expect(res.ok).toBe(true);
  });
});

describe('running without guardrails', () => {
  it('lets a made-up price reach the API, which still refuses it', async () => {
    const bare = await startRig({ guardrails: [] });
    const job = await callTool(
      'create_job',
      { customer_id: 1, property_id: 1, title: 'AC not cooling', trade: 'hvac' },
      bare.ctx,
    );
    const res = await callTool(
      'create_estimate',
      { job_id: (job as { data: { id: number } }).data.id, lines: [{ sku: 'SVC-AC-WETSERVICE', qty: 1, unit_price_paise: 60000 }] },
      bare.ctx,
    );
    expect(res.ok).toBe(false);
    expect(res.guardrail).toBeUndefined();
    if (!res.ok) expect(res.error.code).toBe('price_mismatch');
    await bare.close();
  });

  it('lets a duplicate customer through, which nothing else catches', async () => {
    const bare = await startRig({ guardrails: [] });
    const res = await callTool(
      'create_customer',
      { name: 'Rohit Deshpande', phone: '+919822011045', source: 'phone' },
      bare.ctx,
    );
    expect(res.ok).toBe(true);
    expect(count(bare.db, 'customers', 'phone = ?', '+919822011045')).toBe(2);
    await bare.close();
  });
});

describe('no-premature-customer', () => {
  it('refuses to open a record when the lead gives no address', async () => {
    const bare = await startRig({
      leadText: 'Hello, this is Pradeep Kale, 9765000111. AC is not cooling. Please send someone soon.',
    });
    try {
      await callTool('search_customer', { query: 'Pradeep Kale' }, bare.ctx);
      const res = await callTool(
        'create_customer',
        { name: 'Pradeep Kale', phone: '+919765000111', source: 'whatsapp' },
        bare.ctx,
      );
      expect(res.ok).toBe(false);
      expect(res.guardrail).toBe('no-premature-customer');
      if (!res.ok) expect(res.error.message).toContain('no 6-digit pincode');
      expect(count(bare.db, 'customers')).toBe(40);
    } finally {
      await bare.close();
    }
  });

  it('refuses a locality with no pincode, which cannot be dispatched to', async () => {
    const vague = await startRig({
      leadText: 'Name: Shalini Rao. Phone 9765000123. Address: somewhere in Kothrud, I will send the flat number later.',
    });
    try {
      await callTool('search_customer', { query: 'Shalini Rao' }, vague.ctx);
      const res = await callTool(
        'create_customer',
        { name: 'Shalini Rao', phone: '+919765000123', source: 'phone' },
        vague.ctx,
      );
      expect(res.ok).toBe(false);
      expect(res.guardrail).toBe('no-premature-customer');
      expect(count(vague.db, 'customers')).toBe(40);
    } finally {
      await vague.close();
    }
  });

  it('allows the create when the lead carries a full address', async () => {
    await call('search_customer', { query: 'Zarina Mirza' });
    const res = await call('create_customer', { name: 'Zarina Mirza', phone: '+919777000111', source: 'whatsapp' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(count(rig.db, 'customers')).toBe(41);
  });

  it('allows the create once the run has an address in hand', async () => {
    const bare = await startRig({ leadText: 'Vaibhav Sule, 9765009999. The AC at the back office has stopped.' });
    try {
      await callTool('search_customer', { query: 'Vaibhav Sule' }, bare.ctx);
      const blocked = await callTool(
        'create_customer',
        { name: 'Vaibhav Sule', phone: '+919765009999', source: 'phone' },
        bare.ctx,
      );
      expect(blocked.ok).toBe(false);
      expect(blocked.guardrail).toBe('no-premature-customer');

      // Once a service address has been read, the record is no longer a dead row.
      await callTool('get_property', { property_id: 1 }, bare.ctx);
      const allowed = await callTool(
        'create_customer',
        { name: 'Vaibhav Sule', phone: '+919765009999', source: 'phone' },
        bare.ctx,
      );
      expect(allowed.ok, JSON.stringify(allowed)).toBe(true);
    } finally {
      await bare.close();
    }
  });

  it('is off when the guardrails are off', async () => {
    const bare = await startRig({
      guardrails: [],
      leadText: 'Hello, this is Pradeep Kale, 9765000111. AC is not cooling.',
    });
    try {
      const res = await callTool(
        'create_customer',
        { name: 'Pradeep Kale', phone: '+919765000111', source: 'whatsapp' },
        bare.ctx,
      );
      expect(res.ok, JSON.stringify(res)).toBe(true);
      expect(count(bare.db, 'customers')).toBe(41);
    } finally {
      await bare.close();
    }
  });
});

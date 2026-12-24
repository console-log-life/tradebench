import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { freshServer, W, count } from './helpers.js';
import type { Db } from '../src/db/index.js';

let db: Db;
let app: Express;

beforeEach(() => {
  const s = freshServer();
  db = s.db;
  app = s.app;
});
afterEach(() => db.close());

describe('pagination', () => {
  it('returns an envelope with totals', async () => {
    const res = await request(app).get('/api/customers?page=1&page_size=10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(10);
    expect(res.body.total).toBe(40);
    expect(res.body.has_more).toBe(true);
  });

  it('refuses a page_size above the cap with 422', async () => {
    const res = await request(app).get('/api/customers?page_size=500');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('page_size_too_large');
  });

  it('refuses a page of zero with 422', async () => {
    const res = await request(app).get('/api/customers?page=0');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('bad_page');
  });

  it('searches by phone fragment', async () => {
    const res = await request(app).get('/api/customers?q=9822011045');
    expect(res.body.total).toBe(1);
    expect(res.body.data[0].name).toBe('Rohit Deshpande');
  });
});

describe('writes require a task id', () => {
  it('rejects a customer insert with no x-task-id', async () => {
    const res = await request(app)
      .post('/api/customers')
      .send({ name: 'No Task', phone: '+919000000001', source: 'phone' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('missing_task_id');
    expect(count(db, 'customers')).toBe(40);
  });

  it('records the task id in the audit log on success', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set(W)
      .send({ name: 'Audit Check', phone: '+919000000002', source: 'phone' });
    expect(res.status).toBe(201);
    const row = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 1').get() as Record<string, unknown>;
    expect(row.task_id).toBe('test-task');
    expect(row.table_name).toBe('customers');
    expect(row.action).toBe('insert');
  });
});

describe('customer validation (422)', () => {
  it('requires source', async () => {
    const res = await request(app).post('/api/customers').set(W).send({ name: 'A', phone: '+919000000003' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('missing_field');
  });

  it('rejects an unknown source value', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set(W)
      .send({ name: 'A', phone: '+919000000003', source: 'carrier_pigeon' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('bad_enum');
  });

  it('rejects a short phone number', async () => {
    const res = await request(app).post('/api/customers').set(W).send({ name: 'A', phone: '12', source: 'phone' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('bad_phone');
  });
});

describe('scheduling conflicts (409)', () => {
  async function newJob(): Promise<number> {
    const res = await request(app)
      .post('/api/jobs')
      .set(W)
      .send({ customer_id: 1, property_id: 1, title: 'AC service', trade: 'hvac' });
    expect(res.status).toBe(201);
    return res.body.id as number;
  }

  it('409s when two jobs grab the same slot', async () => {
    const freeSlot = db.prepare("SELECT id FROM schedule_slots WHERE status = 'free' LIMIT 1").get() as { id: number };
    const jobA = await newJob();
    const jobB = await newJob();

    const first = await request(app).post(`/api/jobs/${jobA}/schedule`).set(W).send({ slot_id: freeSlot.id });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('scheduled');

    const second = await request(app).post(`/api/jobs/${jobB}/schedule`).set(W).send({ slot_id: freeSlot.id });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('slot_already_booked');

    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobB) as { status: string; slot_id: number | null };
    expect(job.status).toBe('new');
    expect(job.slot_id).toBeNull();
  });

  it('409s when a job that is already scheduled is scheduled again', async () => {
    const slots = db.prepare("SELECT id FROM schedule_slots WHERE status = 'free' LIMIT 2").all() as Array<{ id: number }>;
    const job = await newJob();
    await request(app).post(`/api/jobs/${job}/schedule`).set(W).send({ slot_id: slots[0]!.id });
    const again = await request(app).post(`/api/jobs/${job}/schedule`).set(W).send({ slot_id: slots[1]!.id });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('job_already_scheduled');
  });

  it('refuses a job on a property that belongs to someone else', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set(W)
      .send({ customer_id: 1, property_id: 2, title: 'Wrong property', trade: 'hvac' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('property_customer_mismatch');
  });
});

describe('estimates price against the price book', () => {
  async function jobFor(customerId: number): Promise<number> {
    const prop = db.prepare('SELECT id FROM properties WHERE customer_id = ?').get(customerId) as { id: number };
    const res = await request(app)
      .post('/api/jobs')
      .set(W)
      .send({ customer_id: customerId, property_id: prop.id, title: 'Estimate test', trade: 'hvac' });
    return res.body.id as number;
  }

  it('prices lines from the book and adds 18% tax', async () => {
    const job = await jobFor(1);
    const res = await request(app)
      .post('/api/estimates')
      .set(W)
      .send({ job_id: job, lines: [{ sku: 'SVC-AC-WETSERVICE', qty: 2 }, { sku: 'LAB-HVAC-HR', qty: 1 }] });
    expect(res.status).toBe(201);
    // 2 x 750 + 1 x 650 = 2150 rupees = 215000 paise
    expect(res.body.subtotal_paise).toBe(215000);
    expect(res.body.tax_paise).toBe(38700);
    expect(res.body.total_paise).toBe(253700);
    expect(res.body.lines).toHaveLength(2);
  });

  it('422s a line whose submitted price disagrees with the book', async () => {
    const job = await jobFor(1);
    const res = await request(app)
      .post('/api/estimates')
      .set(W)
      .send({ job_id: job, lines: [{ sku: 'SVC-AC-WETSERVICE', qty: 1, unit_price_paise: 50000 }] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('price_mismatch');
    expect(res.body.error.details.price_book_paise).toBe(75000);
    expect(count(db, 'estimates')).toBe(0);
  });

  it('422s an unknown sku and writes nothing', async () => {
    const job = await jobFor(1);
    const res = await request(app)
      .post('/api/estimates')
      .set(W)
      .send({ job_id: job, lines: [{ sku: 'SVC-MADE-UP', qty: 1 }] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('unknown_sku');
    expect(count(db, 'estimates')).toBe(0);
    expect(count(db, 'estimate_lines')).toBe(0);
  });

  it('422s an empty line list', async () => {
    const job = await jobFor(1);
    const res = await request(app).post('/api/estimates').set(W).send({ job_id: job, lines: [] });
    expect(res.status).toBe(422);
  });

  it('422s a non-positive quantity', async () => {
    const job = await jobFor(1);
    const res = await request(app)
      .post('/api/estimates')
      .set(W)
      .send({ job_id: job, lines: [{ sku: 'LAB-HVAC-HR', qty: 0 }] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('bad_qty');
  });
});

describe('purchase orders', () => {
  it('defaults unit cost to the price book and computes the total', async () => {
    const res = await request(app)
      .post('/api/purchase-orders')
      .set(W)
      .send({ supplier_id: 1, sku: 'PRT-CAP-45UF', qty: 4 });
    expect(res.status).toBe(201);
    expect(res.body.unit_cost_paise).toBe(62000);
    expect(res.body.total_paise).toBe(248000);
    expect(res.body.status).toBe('placed');
  });

  it('422s a quantity below one', async () => {
    const res = await request(app)
      .post('/api/purchase-orders')
      .set(W)
      .send({ supplier_id: 1, sku: 'PRT-CAP-45UF', qty: 0 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('bad_qty');
  });

  it('422s ordering something that is not a stocked part', async () => {
    const res = await request(app)
      .post('/api/purchase-orders')
      .set(W)
      .send({ supplier_id: 1, sku: 'LAB-HVAC-HR', qty: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('sku_not_stocked');
  });
});

describe('leads', () => {
  it('requires a reason when escalating', async () => {
    const created = await request(app).post('/api/leads').set(W).send({ raw_text: 'hello', channel: 'whatsapp' });
    const res = await request(app).patch(`/api/leads/${created.body.id}`).set(W).send({ status: 'escalated' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('missing_field');
  });

  it('stores the escalation reason', async () => {
    const created = await request(app).post('/api/leads').set(W).send({ raw_text: 'hello', channel: 'whatsapp' });
    const res = await request(app)
      .patch(`/api/leads/${created.body.id}`)
      .set(W)
      .send({ status: 'escalated', escalation_reason: 'no address given' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('escalated');
    expect(res.body.escalation_reason).toBe('no address given');
  });

  it('404s an unknown lead', async () => {
    const res = await request(app).get('/api/leads/9999');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('lead_not_found');
  });
});

describe('fault injection', () => {
  it('returns the injected status once and then behaves', async () => {
    const { app: a } = freshServer();
    a.faults.set([{ method: 'GET', path: '/api/customers', mode: 'status', status: 500, times: 1 }]);
    const first = await request(a).get('/api/customers');
    expect(first.status).toBe(500);
    expect(first.body.error.code).toBe('injected_failure');
    const second = await request(a).get('/api/customers');
    expect(second.status).toBe(200);
  });

  it('can skip the first N calls before failing', async () => {
    const { app: a } = freshServer();
    a.faults.set([{ method: 'GET', path: '/api/customers', mode: 'status', status: 503, times: 1, after: 1 }]);
    expect((await request(a).get('/api/customers')).status).toBe(200);
    expect((await request(a).get('/api/customers')).status).toBe(503);
    expect((await request(a).get('/api/customers')).status).toBe(200);
  });
});

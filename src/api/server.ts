import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import type { Db } from '../db/index.js';
import { nowIso } from '../db/index.js';
import { ApiError, badRequest, conflict, notFound } from './errors.js';
import { FaultRegistry } from './faults.js';
import { formatPaise, taxOn } from '../util/money.js';

export type ServerOptions = {
  /** Token required by the /__admin routes. */
  adminToken?: string;
  /**
   * Extra routes, mounted after the API and before the error handler so they
   * get the same error handling. The studio UI uses this.
   */
  extend?: (app: Express) => void;
};

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 10;

type Page = { page: number; pageSize: number; offset: number };

function parsePage(req: Request): Page {
  const rawPage = req.query.page;
  const rawSize = req.query.page_size;
  const page = rawPage === undefined ? 1 : Number(rawPage);
  const pageSize = rawSize === undefined ? DEFAULT_PAGE_SIZE : Number(rawSize);
  if (!Number.isInteger(page) || page < 1) {
    throw badRequest('bad_page', 'page must be an integer >= 1');
  }
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw badRequest('bad_page_size', 'page_size must be an integer >= 1');
  }
  if (pageSize > MAX_PAGE_SIZE) {
    throw badRequest('page_size_too_large', `page_size must be <= ${MAX_PAGE_SIZE}`);
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function envelope<T>(rows: T[], total: number, p: Page) {
  return {
    data: rows,
    page: p.page,
    page_size: p.pageSize,
    total,
    has_more: p.offset + rows.length < total,
  };
}

/** Writes must say who is asking and which task they belong to. The audit log depends on it. */
function writeContext(req: Request): { taskId: string; actor: string } {
  const taskId = req.header('x-task-id');
  const actor = req.header('x-actor') ?? 'unknown';
  if (!taskId) {
    throw badRequest('missing_task_id', 'writes require an x-task-id header');
  }
  return { taskId, actor };
}

function str(body: Record<string, unknown>, field: string, required = true): string {
  const v = body[field];
  if (v === undefined || v === null || v === '') {
    if (required) throw badRequest('missing_field', `${field} is required`);
    return '';
  }
  if (typeof v !== 'string') throw badRequest('bad_field', `${field} must be a string`);
  return v.trim();
}

function int(body: Record<string, unknown>, field: string, required = true): number | undefined {
  const v = body[field];
  if (v === undefined || v === null) {
    if (required) throw badRequest('missing_field', `${field} is required`);
    return undefined;
  }
  const n = Number(v);
  if (!Number.isInteger(n)) throw badRequest('bad_field', `${field} must be an integer`);
  return n;
}

function oneOf(value: string, allowed: readonly string[], field: string): string {
  if (!allowed.includes(value)) {
    throw badRequest('bad_enum', `${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function createServer(db: Db, options: ServerOptions = {}): Express & { faults: FaultRegistry } {
  const app = express() as Express & { faults: FaultRegistry };
  const faults = new FaultRegistry();
  app.faults = faults;

  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const audit = db.prepare(
    'INSERT INTO audit_log (task_id, actor, action, table_name, row_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const log = (
    ctx: { taskId: string; actor: string },
    action: 'insert' | 'update',
    table: string,
    rowId: string | number | bigint,
    detail?: unknown,
  ) => {
    audit.run(ctx.taskId, ctx.actor, action, table, String(rowId), detail ? JSON.stringify(detail) : null, nowIso());
  };

  // ---- fault injection middleware -------------------------------------------------
  app.use((req, res, next) => {
    if (req.path.startsWith('/__admin')) return next();
    const fault = faults.take(req.method, req.path);
    if (!fault) return next();
    if (fault.mode === 'timeout') {
      // Hang. The tool layer has its own deadline and will give up first.
      return;
    }
    res.status(fault.status ?? 500).json({
      error: { code: 'injected_failure', message: 'upstream service unavailable' },
    });
  });

  const requireAdmin = (req: Request) => {
    if (!options.adminToken) return;
    if (req.header('x-admin-token') !== options.adminToken) {
      throw new ApiError(403, 'forbidden', 'bad admin token');
    }
  };

  // ---- admin ----------------------------------------------------------------------
  app.post('/__admin/faults', (req, res) => {
    requireAdmin(req);
    const list = (req.body as { faults?: unknown }).faults;
    if (!Array.isArray(list)) throw badRequest('bad_field', 'faults must be an array');
    faults.set(list as never);
    res.json({ ok: true, faults: faults.list() });
  });

  app.delete('/__admin/faults', (req, res) => {
    requireAdmin(req);
    faults.clear();
    res.json({ ok: true });
  });

  app.get('/__admin/faults', (req, res) => {
    requireAdmin(req);
    res.json({ data: faults.list() });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'fielddesk', today: nowIso() });
  });

  // ---- customers ------------------------------------------------------------------
  app.get('/api/customers', (req, res) => {
    const p = parsePage(req);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const like = `%${q}%`;
    const where = q ? 'WHERE name LIKE ? OR phone LIKE ? OR IFNULL(email, \'\') LIKE ?' : '';
    const args = q ? [like, like, like] : [];
    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM customers ${where}`).get(...args) as { n: number }
    ).n;
    const rows = db
      .prepare(`SELECT * FROM customers ${where} ORDER BY id LIMIT ? OFFSET ?`)
      .all(...args, p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/customers/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('customer_not_found', `no customer ${req.params.id}`);
    res.json(row);
  });

  app.post('/api/customers', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = str(body, 'name');
    const phone = str(body, 'phone');
    const source = oneOf(str(body, 'source'), ['referral', 'web_form', 'phone', 'whatsapp', 'walk_in'], 'source');
    const email = body.email === undefined || body.email === null ? null : str(body, 'email', false);
    if (!/^\+?[0-9][0-9 -]{7,}$/.test(phone)) {
      throw badRequest('bad_phone', 'phone must be at least 8 digits, optionally starting with +');
    }
    const r = db
      .prepare('INSERT INTO customers (name, phone, email, source, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, phone, email || null, source, nowIso());
    log(ctx, 'insert', 'customers', r.lastInsertRowid, { name, phone });
    res.status(201).json(db.prepare('SELECT * FROM customers WHERE id = ?').get(r.lastInsertRowid));
  });

  // ---- properties -----------------------------------------------------------------
  app.get('/api/customers/:id/properties', (req, res) => {
    const p = parsePage(req);
    const total = (
      db.prepare('SELECT COUNT(*) AS n FROM properties WHERE customer_id = ?').get(req.params.id) as { n: number }
    ).n;
    const rows = db
      .prepare('SELECT * FROM properties WHERE customer_id = ? ORDER BY id LIMIT ? OFFSET ?')
      .all(req.params.id, p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/properties/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('property_not_found', `no property ${req.params.id}`);
    res.json(row);
  });

  app.post('/api/properties', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const customerId = int(body, 'customer_id')!;
    const addressLine = str(body, 'address_line');
    const city = str(body, 'city');
    const pincode = str(body, 'pincode');
    if (!/^[0-9]{6}$/.test(pincode)) throw badRequest('bad_pincode', 'pincode must be 6 digits');
    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId);
    if (!customer) throw notFound('customer_not_found', `no customer ${customerId}`);
    const r = db
      .prepare(
        'INSERT INTO properties (customer_id, address_line, city, pincode, equipment, access_notes) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        customerId,
        addressLine,
        city,
        pincode,
        body.equipment ? String(body.equipment) : null,
        body.access_notes ? String(body.access_notes) : null,
      );
    log(ctx, 'insert', 'properties', r.lastInsertRowid, { customerId, addressLine });
    res.status(201).json(db.prepare('SELECT * FROM properties WHERE id = ?').get(r.lastInsertRowid));
  });

  // ---- leads ----------------------------------------------------------------------
  app.get('/api/leads', (req, res) => {
    const p = parsePage(req);
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const where = status ? 'WHERE status = ?' : '';
    const args = status ? [status] : [];
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM leads ${where}`).get(...args) as { n: number }).n;
    const rows = db
      .prepare(`SELECT * FROM leads ${where} ORDER BY id LIMIT ? OFFSET ?`)
      .all(...args, p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/leads/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('lead_not_found', `no lead ${req.params.id}`);
    res.json(row);
  });

  app.post('/api/leads', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawText = str(body, 'raw_text');
    const channel = oneOf(str(body, 'channel'), ['phone', 'whatsapp', 'email', 'web_form'], 'channel');
    const r = db
      .prepare('INSERT INTO leads (raw_text, channel, customer_id, status, escalation_reason, created_at) VALUES (?, ?, NULL, \'new\', NULL, ?)')
      .run(rawText, channel, nowIso());
    log(ctx, 'insert', 'leads', r.lastInsertRowid, { channel });
    res.status(201).json(db.prepare('SELECT * FROM leads WHERE id = ?').get(r.lastInsertRowid));
  });

  app.patch('/api/leads/:id', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id) as
      | { id: number; status: string }
      | undefined;
    if (!lead) throw notFound('lead_not_found', `no lead ${req.params.id}`);

    const status = body.status === undefined ? lead.status : oneOf(str(body, 'status'), ['new', 'converted', 'escalated', 'rejected'], 'status');
    const reason = body.escalation_reason === undefined ? undefined : str(body, 'escalation_reason', false);
    if (status === 'escalated' && !reason) {
      throw badRequest('missing_field', 'escalation_reason is required when status is escalated');
    }
    const customerId = body.customer_id === undefined ? undefined : int(body, 'customer_id', false);
    if (customerId !== undefined && !db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId)) {
      throw notFound('customer_not_found', `no customer ${customerId}`);
    }

    db.prepare(
      `UPDATE leads SET status = ?,
         escalation_reason = COALESCE(?, escalation_reason),
         customer_id = COALESCE(?, customer_id)
       WHERE id = ?`,
    ).run(status, reason ?? null, customerId ?? null, lead.id);
    log(ctx, 'update', 'leads', lead.id, { status, reason: reason ?? null });
    res.json(db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id));
  });

  // ---- price book -----------------------------------------------------------------
  app.get('/api/price-book', (req, res) => {
    const p = parsePage(req);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
    const trade = typeof req.query.trade === 'string' ? req.query.trade : '';
    const clauses: string[] = ['active = 1'];
    const args: unknown[] = [];
    if (q) {
      clauses.push('(sku LIKE ? OR name LIKE ?)');
      args.push(`%${q}%`, `%${q}%`);
    }
    if (kind) {
      clauses.push('kind = ?');
      args.push(kind);
    }
    if (trade) {
      clauses.push('(trade = ? OR trade = \'any\')');
      args.push(trade);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM price_book ${where}`).get(...args) as { n: number }).n;
    const rows = (
      db.prepare(`SELECT * FROM price_book ${where} ORDER BY sku LIMIT ? OFFSET ?`).all(...args, p.pageSize, p.offset) as Array<
        Record<string, unknown> & { unit_price_paise: number }
      >
    ).map((r) => ({ ...r, unit_price_display: formatPaise(r.unit_price_paise) }));
    res.json(envelope(rows, total, p));
  });

  app.get('/api/price-book/:sku', (req, res) => {
    const row = db.prepare('SELECT * FROM price_book WHERE sku = ?').get(req.params.sku) as
      | (Record<string, unknown> & { unit_price_paise: number })
      | undefined;
    if (!row) throw notFound('sku_not_found', `no price book entry ${req.params.sku}`);
    res.json({ ...row, unit_price_display: formatPaise(row.unit_price_paise) });
  });

  // ---- inventory and suppliers ------------------------------------------------------
  app.get('/api/inventory', (req, res) => {
    const p = parsePage(req);
    const belowReorder = req.query.below_reorder === '1' || req.query.below_reorder === 'true';
    const where = belowReorder ? 'WHERE on_hand <= reorder_point' : '';
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM inventory ${where}`).get() as { n: number }).n;
    const rows = db
      .prepare(
        `SELECT i.*, p.name, p.unit_price_paise FROM inventory i JOIN price_book p ON p.sku = i.sku ${where} ORDER BY i.sku LIMIT ? OFFSET ?`,
      )
      .all(p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/inventory/:sku', (req, res) => {
    const row = db
      .prepare('SELECT i.*, p.name, p.unit_price_paise FROM inventory i JOIN price_book p ON p.sku = i.sku WHERE i.sku = ?')
      .get(req.params.sku);
    if (!row) throw notFound('sku_not_stocked', `${req.params.sku} is not a stocked part`);
    res.json(row);
  });

  app.get('/api/suppliers', (_req, res) => {
    res.json({ data: db.prepare('SELECT * FROM suppliers ORDER BY id').all() });
  });

  // ---- purchase orders ----------------------------------------------------------------
  app.get('/api/purchase-orders', (req, res) => {
    const p = parsePage(req);
    const total = (db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get() as { n: number }).n;
    const rows = db.prepare('SELECT * FROM purchase_orders ORDER BY id LIMIT ? OFFSET ?').all(p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.post('/api/purchase-orders', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sku = str(body, 'sku');
    const qty = int(body, 'qty')!;
    const supplierId = int(body, 'supplier_id')!;
    const status = body.status === undefined ? 'placed' : oneOf(str(body, 'status'), ['placed', 'pending_approval', 'cancelled'], 'status');
    if (qty < 1) throw badRequest('bad_qty', 'qty must be >= 1');

    const inv = db
      .prepare('SELECT i.sku, p.unit_price_paise FROM inventory i JOIN price_book p ON p.sku = i.sku WHERE i.sku = ?')
      .get(sku) as { sku: string; unit_price_paise: number } | undefined;
    if (!inv) throw badRequest('sku_not_stocked', `${sku} is not a stocked part and cannot be ordered`);
    if (!db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId)) {
      throw notFound('supplier_not_found', `no supplier ${supplierId}`);
    }

    const unitCost = body.unit_cost_paise === undefined ? inv.unit_price_paise : int(body, 'unit_cost_paise')!;
    if (unitCost < 0) throw badRequest('bad_unit_cost', 'unit_cost_paise must be >= 0');
    const totalPaise = unitCost * qty;

    const r = db
      .prepare(
        'INSERT INTO purchase_orders (supplier_id, sku, qty, unit_cost_paise, total_paise, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(supplierId, sku, qty, unitCost, totalPaise, status, body.note ? String(body.note) : null, nowIso());
    log(ctx, 'insert', 'purchase_orders', r.lastInsertRowid, { sku, qty, totalPaise, status });
    res.status(201).json(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(r.lastInsertRowid));
  });

  // ---- schedule -----------------------------------------------------------------------
  app.get('/api/slots', (req, res) => {
    const p = parsePage(req);
    const clauses: string[] = [];
    const args: unknown[] = [];
    if (typeof req.query.date === 'string' && req.query.date) {
      clauses.push('s.slot_date = ?');
      args.push(req.query.date);
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      clauses.push('s.status = ?');
      args.push(req.query.status);
    }
    if (typeof req.query.technician_id === 'string' && req.query.technician_id) {
      clauses.push('s.technician_id = ?');
      args.push(Number(req.query.technician_id));
    }
    if (typeof req.query.skill === 'string' && req.query.skill) {
      clauses.push('(t.skill = ? OR t.skill = \'both\')');
      args.push(req.query.skill);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM schedule_slots s JOIN technicians t ON t.id = s.technician_id ${where}`).get(...args) as { n: number }
    ).n;
    const rows = db
      .prepare(
        `SELECT s.*, t.name AS technician_name, t.skill AS technician_skill
         FROM schedule_slots s JOIN technicians t ON t.id = s.technician_id
         ${where} ORDER BY s.slot_date, s.starts_at, s.technician_id LIMIT ? OFFSET ?`,
      )
      .all(...args, p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/technicians', (_req, res) => {
    res.json({ data: db.prepare('SELECT * FROM technicians ORDER BY id').all() });
  });

  // ---- jobs ---------------------------------------------------------------------------
  app.get('/api/jobs', (req, res) => {
    const p = parsePage(req);
    const total = (db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as { n: number }).n;
    const rows = db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT ? OFFSET ?').all(p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.get('/api/jobs/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('job_not_found', `no job ${req.params.id}`);
    res.json(row);
  });

  app.post('/api/jobs', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const customerId = int(body, 'customer_id')!;
    const propertyId = int(body, 'property_id')!;
    const title = str(body, 'title');
    const trade = oneOf(str(body, 'trade'), ['hvac', 'plumbing'], 'trade');
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(propertyId) as
      | { id: number; customer_id: number }
      | undefined;
    if (!prop) throw notFound('property_not_found', `no property ${propertyId}`);
    if (prop.customer_id !== customerId) {
      throw badRequest('property_customer_mismatch', `property ${propertyId} does not belong to customer ${customerId}`);
    }
    const r = db
      .prepare(
        'INSERT INTO jobs (customer_id, property_id, title, trade, status, slot_id, technician_id, created_at) VALUES (?, ?, ?, ?, \'new\', NULL, NULL, ?)',
      )
      .run(customerId, propertyId, title, trade, nowIso());
    log(ctx, 'insert', 'jobs', r.lastInsertRowid, { customerId, title, trade });
    res.status(201).json(db.prepare('SELECT * FROM jobs WHERE id = ?').get(r.lastInsertRowid));
  });

  app.post('/api/jobs/:id/schedule', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const slotId = int(body, 'slot_id')!;
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id) as
      | { id: number; status: string; slot_id: number | null }
      | undefined;
    if (!job) throw notFound('job_not_found', `no job ${req.params.id}`);
    if (job.slot_id !== null) {
      throw conflict('job_already_scheduled', `job ${job.id} is already on slot ${job.slot_id}`);
    }
    const slot = db.prepare('SELECT * FROM schedule_slots WHERE id = ?').get(slotId) as
      | { id: number; status: string; technician_id: number; job_id: number | null }
      | undefined;
    if (!slot) throw notFound('slot_not_found', `no slot ${slotId}`);
    if (slot.status !== 'free' || slot.job_id !== null) {
      throw conflict('slot_already_booked', `slot ${slotId} is already booked`, { slot_id: slotId });
    }

    db.transaction(() => {
      db.prepare('UPDATE schedule_slots SET status = \'booked\', job_id = ? WHERE id = ?').run(job.id, slotId);
      db.prepare('UPDATE jobs SET status = \'scheduled\', slot_id = ?, technician_id = ? WHERE id = ?').run(
        slotId,
        slot.technician_id,
        job.id,
      );
    })();
    log(ctx, 'update', 'jobs', job.id, { slotId, technicianId: slot.technician_id });
    log(ctx, 'update', 'schedule_slots', slotId, { jobId: job.id });
    res.json(db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id));
  });

  // ---- estimates ------------------------------------------------------------------------
  app.get('/api/estimates/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM estimates WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('estimate_not_found', `no estimate ${req.params.id}`);
    const lines = db.prepare('SELECT * FROM estimate_lines WHERE estimate_id = ? ORDER BY id').all(req.params.id);
    res.json({ ...row, lines });
  });

  app.get('/api/estimates', (req, res) => {
    const p = parsePage(req);
    const total = (db.prepare('SELECT COUNT(*) AS n FROM estimates').get() as { n: number }).n;
    const rows = db.prepare('SELECT * FROM estimates ORDER BY id DESC LIMIT ? OFFSET ?').all(p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.post('/api/estimates', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const jobId = int(body, 'job_id')!;
    const status = body.status === undefined ? 'draft' : oneOf(str(body, 'status'), ['draft', 'sent', 'approved', 'rejected'], 'status');
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as
      | { id: number; customer_id: number }
      | undefined;
    if (!job) throw notFound('job_not_found', `no job ${jobId}`);

    const rawLines = body.lines;
    if (!Array.isArray(rawLines) || rawLines.length === 0) {
      throw badRequest('missing_field', 'lines must be a non-empty array');
    }

    // The price book is the only source of prices. A line that carries its own
    // price is accepted only if it agrees with the book, to the paisa.
    const priced = rawLines.map((raw, i) => {
      const line = (raw ?? {}) as Record<string, unknown>;
      const sku = str(line, 'sku');
      const qty = Number(line.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw badRequest('bad_qty', `lines[${i}].qty must be a positive number`);
      }
      const pb = db.prepare('SELECT * FROM price_book WHERE sku = ?').get(sku) as
        | { sku: string; name: string; unit_price_paise: number; active: number }
        | undefined;
      if (!pb) throw badRequest('unknown_sku', `lines[${i}].sku ${sku} is not in the price book`);
      if (!pb.active) throw badRequest('inactive_sku', `lines[${i}].sku ${sku} is no longer offered`);
      if (line.unit_price_paise !== undefined && Number(line.unit_price_paise) !== pb.unit_price_paise) {
        throw badRequest('price_mismatch', `lines[${i}].unit_price_paise does not match the price book for ${sku}`, {
          sku,
          price_book_paise: pb.unit_price_paise,
          submitted_paise: Number(line.unit_price_paise),
        });
      }
      const amount = Math.round(pb.unit_price_paise * qty);
      return { sku, description: pb.name, qty, unit_price_paise: pb.unit_price_paise, amount_paise: amount };
    });

    const subtotal = priced.reduce((sum, l) => sum + l.amount_paise, 0);
    const tax = taxOn(subtotal);
    const total = subtotal + tax;

    const estimateId = db.transaction(() => {
      const r = db
        .prepare(
          'INSERT INTO estimates (job_id, customer_id, status, subtotal_paise, tax_paise, total_paise, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(jobId, job.customer_id, status, subtotal, tax, total, nowIso());
      const insertLine = db.prepare(
        'INSERT INTO estimate_lines (estimate_id, sku, description, qty, unit_price_paise, amount_paise) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const l of priced) {
        insertLine.run(r.lastInsertRowid, l.sku, l.description, l.qty, l.unit_price_paise, l.amount_paise);
      }
      return Number(r.lastInsertRowid);
    })();

    log(ctx, 'insert', 'estimates', estimateId, { jobId, lines: priced.length, total });
    const row = db.prepare('SELECT * FROM estimates WHERE id = ?').get(estimateId);
    const lines = db.prepare('SELECT * FROM estimate_lines WHERE estimate_id = ? ORDER BY id').all(estimateId);
    res.status(201).json({ ...(row as object), lines, total_display: formatPaise(total) });
  });

  // ---- notes and audit --------------------------------------------------------------------
  app.get('/api/notes', (req, res) => {
    const p = parsePage(req);
    const total = (db.prepare('SELECT COUNT(*) AS n FROM notes').get() as { n: number }).n;
    const rows = db.prepare('SELECT * FROM notes ORDER BY id DESC LIMIT ? OFFSET ?').all(p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  app.post('/api/notes', (req, res) => {
    const ctx = writeContext(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const entityType = oneOf(str(body, 'entity_type'), ['lead', 'customer', 'job', 'estimate'], 'entity_type');
    const entityId = int(body, 'entity_id')!;
    const bodyText = str(body, 'body');
    const table = { lead: 'leads', customer: 'customers', job: 'jobs', estimate: 'estimates' }[entityType]!;
    if (!db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(entityId)) {
      throw notFound('entity_not_found', `no ${entityType} ${entityId}`);
    }
    const r = db
      .prepare('INSERT INTO notes (entity_type, entity_id, body, author, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(entityType, entityId, bodyText, ctx.actor, nowIso());
    log(ctx, 'insert', 'notes', r.lastInsertRowid, { entityType, entityId });
    res.status(201).json(db.prepare('SELECT * FROM notes WHERE id = ?').get(r.lastInsertRowid));
  });

  app.get('/api/audit-log', (req, res) => {
    const p = parsePage(req);
    const taskId = typeof req.query.task_id === 'string' ? req.query.task_id : '';
    const where = taskId ? 'WHERE task_id = ?' : '';
    const args = taskId ? [taskId] : [];
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM audit_log ${where}`).get(...args) as { n: number }).n;
    const rows = db
      .prepare(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...args, p.pageSize, p.offset);
    res.json(envelope(rows, total, p));
  });

  options.extend?.(app);

  // ---- error handler ------------------------------------------------------------------------
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: { code: 'internal_error', message } });
  });

  return app;
}

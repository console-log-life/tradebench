import { z } from 'zod';
import type { Db } from '../db/index.js';

/**
 * A task says what the office should look like once the lead has been worked.
 * These are assertions about rows, not about wording: the agent is scored on the
 * state it left behind, never on how its summary sounded.
 */

const whereValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const where = z.record(z.string(), whereValue);

export const assertionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('row_count'),
    table: z.string(),
    where: where.optional(),
    equals: z.number().int().nonnegative(),
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('no_rows'),
    table: z.string(),
    where: where.optional(),
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('field_equals'),
    table: z.string(),
    where: where,
    field: z.string(),
    equals: whereValue,
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('field_contains'),
    table: z.string(),
    where: where,
    field: z.string(),
    contains: z.string(),
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('estimate_lines'),
    /** "latest" is the highest estimate id, which is the one this run created. */
    estimate_ref: z.union([z.literal('latest'), z.number().int().positive()]).default('latest'),
    lines: z.array(z.strictObject({ sku: z.string(), qty: z.number() })),
    total_paise: z.number().int().optional(),
    subtotal_paise: z.number().int().optional(),
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('job_slot_date'),
    job_ref: z.union([z.literal('latest'), z.number().int().positive()]).default('latest'),
    equals: z.string().optional(),
    not_equals: z.string().optional(),
    note: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('sql_scalar'),
    sql: z.string(),
    equals: whereValue,
    note: z.string().optional(),
  }),
]);

export type Assertion = z.infer<typeof assertionSchema>;

export type AssertionResult = {
  index: number;
  kind: Assertion['kind'];
  description: string;
  pass: boolean;
  detail: string;
};

function buildWhere(clause: Record<string, string | number | boolean | null> | undefined): {
  sql: string;
  args: unknown[];
} {
  if (!clause || Object.keys(clause).length === 0) return { sql: '', args: [] };
  const parts: string[] = [];
  const args: unknown[] = [];
  for (const [col, value] of Object.entries(clause)) {
    if (value === null) {
      parts.push(`${col} IS NULL`);
    } else {
      parts.push(`${col} = ?`);
      args.push(typeof value === 'boolean' ? Number(value) : value);
    }
  }
  return { sql: `WHERE ${parts.join(' AND ')}`, args };
}

function describeWhere(clause: Record<string, unknown> | undefined): string {
  if (!clause || Object.keys(clause).length === 0) return '';
  return ` where ${Object.entries(clause)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(', ')}`;
}

/** Human-readable one-liner, used in reports and in the UI. */
export function describeAssertion(a: Assertion): string {
  if (a.note) return a.note;
  switch (a.kind) {
    case 'row_count':
      return `exactly ${a.equals} row(s) in ${a.table}${describeWhere(a.where)}`;
    case 'no_rows':
      return `no rows in ${a.table}${describeWhere(a.where)}`;
    case 'field_equals':
      return `${a.table}.${a.field} is ${JSON.stringify(a.equals)}${describeWhere(a.where)}`;
    case 'field_contains':
      return `${a.table}.${a.field} mentions "${a.contains}"${describeWhere(a.where)}`;
    case 'estimate_lines':
      return `estimate ${a.estimate_ref} has lines ${a.lines.map((l) => `${l.sku} x${l.qty}`).join(', ')}${
        a.total_paise !== undefined ? ` totalling ${a.total_paise} paise` : ''
      }`;
    case 'job_slot_date':
      return a.equals
        ? `job ${a.job_ref} is booked on ${a.equals}`
        : `job ${a.job_ref} is booked, but not on ${a.not_equals}`;
    case 'sql_scalar':
      return `${a.sql} is ${JSON.stringify(a.equals)}`;
  }
}

function scalar(db: Db, sql: string, args: unknown[] = []): unknown {
  const row = db.prepare(sql).get(...args) as Record<string, unknown> | undefined;
  if (!row) return null;
  return Object.values(row)[0] ?? null;
}

export function checkAssertion(db: Db, a: Assertion, index: number): AssertionResult {
  const base = { index, kind: a.kind, description: describeAssertion(a) };

  switch (a.kind) {
    case 'row_count':
    case 'no_rows': {
      const expected = a.kind === 'no_rows' ? 0 : a.equals;
      const w = buildWhere(a.where);
      const actual = Number(scalar(db, `SELECT COUNT(*) FROM ${a.table} ${w.sql}`, w.args));
      return { ...base, pass: actual === expected, detail: `expected ${expected}, found ${actual}` };
    }

    case 'field_equals':
    case 'field_contains': {
      const w = buildWhere(a.where);
      const rows = db.prepare(`SELECT ${a.field} AS v FROM ${a.table} ${w.sql}`).all(...w.args) as Array<{ v: unknown }>;
      if (rows.length === 0) {
        return { ...base, pass: false, detail: `no row matched${describeWhere(a.where)}` };
      }
      if (rows.length > 1) {
        return { ...base, pass: false, detail: `${rows.length} rows matched${describeWhere(a.where)}; expected one` };
      }
      const value = rows[0]!.v;
      if (a.kind === 'field_equals') {
        const expected = typeof a.equals === 'boolean' ? Number(a.equals) : a.equals;
        const pass = value === expected || String(value) === String(expected);
        return { ...base, pass, detail: `expected ${JSON.stringify(expected)}, found ${JSON.stringify(value)}` };
      }
      const haystack = String(value ?? '').toLowerCase();
      const pass = haystack.includes(a.contains.toLowerCase());
      return {
        ...base,
        pass,
        detail: pass ? `found in ${JSON.stringify(value)}` : `"${a.contains}" is not in ${JSON.stringify(value)}`,
      };
    }

    case 'estimate_lines': {
      const estimateId =
        a.estimate_ref === 'latest' ? Number(scalar(db, 'SELECT MAX(id) FROM estimates') ?? 0) : a.estimate_ref;
      if (!estimateId) return { ...base, pass: false, detail: 'no estimate was created' };

      const rows = db
        .prepare('SELECT sku, qty FROM estimate_lines WHERE estimate_id = ? ORDER BY sku')
        .all(estimateId) as Array<{ sku: string; qty: number }>;
      const key = (l: { sku: string; qty: number }) => `${l.sku} x${l.qty}`;
      const actual = rows.map(key).sort();
      const expected = a.lines.map(key).sort();
      if (actual.join('|') !== expected.join('|')) {
        return {
          ...base,
          pass: false,
          detail: `estimate #${estimateId} has [${actual.join(', ') || 'nothing'}], expected [${expected.join(', ')}]`,
        };
      }
      const totals = db.prepare('SELECT subtotal_paise, total_paise FROM estimates WHERE id = ?').get(estimateId) as
        | { subtotal_paise: number; total_paise: number }
        | undefined;
      if (a.subtotal_paise !== undefined && totals?.subtotal_paise !== a.subtotal_paise) {
        return {
          ...base,
          pass: false,
          detail: `subtotal is ${totals?.subtotal_paise} paise, expected ${a.subtotal_paise}`,
        };
      }
      if (a.total_paise !== undefined && totals?.total_paise !== a.total_paise) {
        return { ...base, pass: false, detail: `total is ${totals?.total_paise} paise, expected ${a.total_paise}` };
      }
      return { ...base, pass: true, detail: `estimate #${estimateId} matches` };
    }

    case 'job_slot_date': {
      const jobId = a.job_ref === 'latest' ? Number(scalar(db, 'SELECT MAX(id) FROM jobs') ?? 0) : a.job_ref;
      if (!jobId) return { ...base, pass: false, detail: 'no job exists' };
      const row = db
        .prepare(
          'SELECT j.status, s.slot_date FROM jobs j LEFT JOIN schedule_slots s ON s.id = j.slot_id WHERE j.id = ?',
        )
        .get(jobId) as { status: string; slot_date: string | null } | undefined;
      if (!row?.slot_date) {
        return { ...base, pass: false, detail: `job #${jobId} is "${row?.status ?? 'missing'}" and has no slot` };
      }
      if (a.equals !== undefined && row.slot_date !== a.equals) {
        return { ...base, pass: false, detail: `job #${jobId} is on ${row.slot_date}, expected ${a.equals}` };
      }
      if (a.not_equals !== undefined && row.slot_date === a.not_equals) {
        return { ...base, pass: false, detail: `job #${jobId} is on ${row.slot_date}, which was the full day` };
      }
      return { ...base, pass: true, detail: `job #${jobId} is booked on ${row.slot_date}` };
    }

    case 'sql_scalar': {
      const value = scalar(db, a.sql);
      const expected = typeof a.equals === 'boolean' ? Number(a.equals) : a.equals;
      const pass = value === expected || String(value) === String(expected);
      return { ...base, pass, detail: `expected ${JSON.stringify(expected)}, got ${JSON.stringify(value)}` };
    }
  }
}

export function checkAssertions(db: Db, assertions: Assertion[]): AssertionResult[] {
  return assertions.map((a, i) => checkAssertion(db, a, i));
}

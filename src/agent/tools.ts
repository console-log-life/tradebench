import { z } from 'zod';
import type { FieldDeskClient } from './client.js';
import { checkGuardrails, type Guardrail, DEFAULT_GUARDRAILS } from './guardrails.js';
import { formatPaise } from '../util/money.js';
import { matchCustomers, type CustomerLike } from '../util/fuzzy.js';
import { extractLeadFacts, type LeadFacts } from '../util/leadFacts.js';
import { resolveDatePhrase } from '../util/dates.js';
import { TODAY } from '../db/index.js';

/**
 * The agent's hands. Each tool is a typed, validated wrapper over one or two
 * FieldDesk endpoints: narrow enough that the model cannot wander, wide enough
 * that a real lead can actually be worked to completion.
 */

export type ToolOk = { ok: true; data: unknown };
export type ToolErr = { ok: false; error: { code: string; message: string; details?: unknown } };
export type ToolResult = ToolOk | ToolErr;

export type RunState = {
  escalated: boolean;
  escalationReason: string | null;
  /** Customer searches so far, read by the no-duplicate guardrail. */
  searches: Array<{ query: string }>;
  /** What the lead itself provided, parsed once before the first step. */
  leadFacts: LeadFacts;
  /** Service addresses this run has actually read or created. */
  propertiesKnown: number;
  /** Visits this run has successfully booked. */
  jobsScheduled: number;
};

export type ToolContext = {
  client: FieldDeskClient;
  state: RunState;
  guardrails: Guardrail[];
};

export function newRunState(leadText = ''): RunState {
  return {
    escalated: false,
    escalationReason: null,
    searches: [],
    leadFacts: extractLeadFacts(leadText),
    propertiesKnown: 0,
    jobsScheduled: 0,
  };
}

const err = (code: string, message: string, details?: unknown): ToolErr => ({ ok: false, error: { code, message, details } });

export type ToolDef<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  /** True if a refusal should end the run (escalation is a legitimate ending). */
  terminal?: boolean;
  handler(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
};

// ---------------------------------------------------------------------------

const searchCustomer: ToolDef = {
  name: 'search_customer',
  description:
    'Search existing customers by name, phone number or email. Always do this before creating a customer. Returns close matches with a similarity score.',
  schema: z.strictObject({
    query: z.string().min(2).describe('A name, phone number or email address to look for.'),
  }),
  async handler(args, ctx) {
    const { query } = args as { query: string };
    ctx.state.searches.push({ query });
    const res = await ctx.client.getAll<CustomerLike>(`/api/customers?q=${encodeURIComponent(query)}`);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);

    // The API only does substring matching, so widen the net ourselves when it finds nothing.
    let rows = res.data;
    if (rows.length === 0) {
      const all = await ctx.client.getAll<CustomerLike>('/api/customers');
      if (!all.ok) return err(all.error.code, all.error.message);
      rows = all.data;
    }
    const scored = matchCustomers({ name: query, phone: query, email: query }, rows).slice(0, 5);
    return {
      ok: true,
      data: {
        query,
        match_count: scored.length,
        matches: scored.map((m) => ({
          customer_id: m.customer.id,
          name: m.customer.name,
          phone: m.customer.phone,
          email: m.customer.email ?? null,
          score: Number(m.score.toFixed(3)),
          why: m.reason,
        })),
      },
    };
  },
};

const createCustomer: ToolDef = {
  name: 'create_customer',
  description:
    'Create a customer record. Only use this after search_customer has come back with no match. Needs a real name and phone number.',
  schema: z.strictObject({
    name: z.string().min(2).describe('Full name as the customer gave it.'),
    phone: z.string().min(8).describe('Phone number, e.g. +919822011045.'),
    source: z.enum(['referral', 'web_form', 'phone', 'whatsapp', 'walk_in']).describe('Channel the lead arrived on.'),
    email: z.string().optional().describe('Email address, if the customer gave one.'),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post('/api/customers', args);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    return { ok: true, data: res.data };
  },
};

const createProperty: ToolDef = {
  name: 'create_property',
  description:
    'Add a service address for a customer. A job cannot be booked without one. Needs the full address and a 6-digit pincode exactly as the customer gave them.',
  schema: z.strictObject({
    customer_id: z.number().int().positive(),
    address_line: z.string().min(5).describe('Flat/house, building, street, locality.'),
    city: z.string().min(2),
    pincode: z.string().regex(/^[0-9]{6}$/, 'pincode must be 6 digits'),
    equipment: z.string().optional().describe('Make, capacity and year, if known, e.g. "Voltas 1.5-ton split AC, 2018".'),
    access_notes: z.string().optional(),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post('/api/properties', args);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    ctx.state.propertiesKnown += 1;
    return { ok: true, data: res.data };
  },
};

const getProperty: ToolDef = {
  name: 'get_property',
  description:
    'Read a service address and the equipment installed there. Give either a property_id, or a customer_id to list that customer\'s addresses.',
  schema: z.strictObject({
    property_id: z.number().int().positive().optional(),
    customer_id: z.number().int().positive().optional(),
  }),
  async handler(args, ctx) {
    const a = args as { property_id?: number; customer_id?: number };
    if (a.property_id === undefined && a.customer_id === undefined) {
      return err('bad_args', 'Give either property_id or customer_id.');
    }
    if (a.property_id !== undefined) {
      const res = await ctx.client.get(`/api/properties/${a.property_id}`);
      if (!res.ok) return err(res.error.code, res.error.message);
      ctx.state.propertiesKnown += 1;
      return { ok: true, data: res.data };
    }
    const res = await ctx.client.getAll(`/api/customers/${a.customer_id}/properties`);
    if (!res.ok) return err(res.error.code, res.error.message);
    ctx.state.propertiesKnown += res.data.length;
    return { ok: true, data: { properties: res.data } };
  },
};

const lookupPrice: ToolDef = {
  name: 'lookup_price',
  description:
    'Look up the price book. Give a sku for one exact entry, or a search term to find candidates. This is the only acceptable source of prices. '
    + 'Each entry says whether labour_included is true: if it is false, the price does not cover the technician\'s time and you must quote labour hours beside it. '
    + 'To find the labour rates, call this with kind "labour" and the trade; labour is priced by the hour, so the words of the fault do not narrow it.',
  schema: z.strictObject({
    sku: z.string().optional().describe('Exact SKU, e.g. "SVC-AC-WETSERVICE".'),
    query: z.string().optional().describe('Words from the service or part name, e.g. "gas charging".'),
    kind: z.enum(['labour', 'part', 'service']).optional(),
    trade: z.enum(['hvac', 'plumbing']).optional(),
  }),
  async handler(args, ctx) {
    const a = args as { sku?: string; query?: string; kind?: string; trade?: string };
    if (a.sku) {
      const res = await ctx.client.get<PriceBookEntry>(`/api/price-book/${encodeURIComponent(a.sku)}`);
      if (!res.ok) return err(res.error.code, res.error.message);
      return {
        ok: true,
        data: {
          ...res.data,
          labour_included: Boolean(res.data.labour_included),
          price: formatPaise(res.data.unit_price_paise),
        },
      };
    }
    const params = new URLSearchParams();
    // Labour is charged by the hour whatever the fault was, so a fault description
    // only narrows the list to nothing. Ignore it and return the rates themselves.
    if (a.query && a.kind !== 'labour') params.set('q', a.query);
    if (a.kind) params.set('kind', a.kind);
    if (a.trade) params.set('trade', a.trade);
    const res = await ctx.client.getAll<PriceBookEntry>(`/api/price-book?${params.toString()}`);
    if (!res.ok) return err(res.error.code, res.error.message);
    return {
      ok: true,
      data: {
        match_count: res.data.length,
        ...(a.query && a.kind === 'labour'
          ? { note: `"${a.query}" was ignored: labour is priced by the hour, not by the fault.` }
          : {}),
        entries: res.data.slice(0, 25).map((r) => ({
          sku: r.sku,
          name: r.name,
          kind: r.kind,
          unit: r.unit,
          unit_price_paise: r.unit_price_paise,
          price: formatPaise(r.unit_price_paise),
          labour_included: Boolean(r.labour_included),
        })),
      },
    };
  },
};

type PriceBookEntry = {
  sku: string;
  name: string;
  unit: string;
  kind: string;
  unit_price_paise: number;
  labour_included?: number;
};

const resolveDate: ToolDef = {
  name: 'resolve_date',
  description:
    'Turn what the customer wrote about timing ("Wednesday", "tomorrow", "3rd March") into a calendar date. Always use this before find_slots instead of working the day out yourself.',
  schema: z.strictObject({
    phrase: z.string().min(1).describe('The customer\'s own words about when, e.g. "Wednesday" or "day after tomorrow".'),
  }),
  async handler(args) {
    const { phrase } = args as { phrase: string };
    const resolved = resolveDatePhrase(phrase, TODAY);
    if (!resolved) {
      return err(
        'unresolvable_date',
        `"${phrase}" does not name a day I can book. Ask the customer which date they mean, or escalate.`,
        { phrase, today: TODAY },
      );
    }
    return {
      ok: true,
      data: { phrase, today: TODAY, date: resolved.date, interpretation: resolved.interpretation },
    };
  },
};

const createJob: ToolDef = {
  name: 'create_job',
  description: 'Open a job against a customer and one of their service addresses. Do this before estimating or scheduling.',
  schema: z.strictObject({
    customer_id: z.number().int().positive(),
    property_id: z.number().int().positive(),
    title: z.string().min(3).describe('Short description of the fault, in the customer\'s own words where possible.'),
    trade: z.enum(['hvac', 'plumbing']),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post('/api/jobs', args);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    return { ok: true, data: res.data };
  },
};

const createEstimate: ToolDef = {
  name: 'create_estimate',
  description:
    'Quote a job. Every line must name a SKU that exists in the price book; the price comes from the book, not from you. Tax is added automatically.',
  schema: z.strictObject({
    job_id: z.number().int().positive(),
    lines: z
      .array(
        z.strictObject({
          sku: z.string().min(3),
          qty: z.number().positive().describe('Hours for labour, units for parts and services.'),
          unit_price_paise: z.number().int().optional().describe('Optional. If given it must equal the price book exactly.'),
        }),
      )
      .min(1),
    status: z.enum(['draft', 'sent']).optional(),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post<{ total_paise: number }>('/api/estimates', args);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    return { ok: true, data: { ...res.data, total: formatPaise(res.data.total_paise) } };
  },
};

const checkInventory: ToolDef = {
  name: 'check_inventory',
  description:
    'Check stock for a part. Returns on_hand, the reorder point, and whether the part needs reordering. Only parts are stocked; labour and services are not.',
  schema: z.strictObject({
    sku: z.string().min(3),
  }),
  async handler(args, ctx) {
    const { sku } = args as { sku: string };
    const res = await ctx.client.get<{ sku: string; on_hand: number; reorder_point: number; preferred_supplier_id: number; name: string }>(
      `/api/inventory/${encodeURIComponent(sku)}`,
    );
    if (!res.ok) return err(res.error.code, res.error.message);
    return {
      ok: true,
      data: {
        ...res.data,
        needs_reorder: res.data.on_hand <= res.data.reorder_point,
        shortfall: Math.max(0, res.data.reorder_point + 1 - res.data.on_hand),
      },
    };
  },
};

const createPurchaseOrder: ToolDef = {
  name: 'create_purchase_order',
  description:
    'Order a part from a supplier. Defaults to the part\'s preferred supplier. Orders over the approval limit are refused: escalate those instead.',
  schema: z.strictObject({
    sku: z.string().min(3),
    qty: z.number().int().positive(),
    supplier_id: z.number().int().positive().optional(),
    note: z.string().optional(),
  }),
  async handler(args, ctx) {
    const a = args as { sku: string; qty: number; supplier_id?: number; note?: string };
    let supplierId = a.supplier_id;
    if (supplierId === undefined) {
      const inv = await ctx.client.get<{ preferred_supplier_id: number }>(`/api/inventory/${encodeURIComponent(a.sku)}`);
      if (!inv.ok) return err(inv.error.code, inv.error.message);
      supplierId = inv.data.preferred_supplier_id;
    }
    const res = await ctx.client.post<{ total_paise: number }>('/api/purchase-orders', {
      sku: a.sku,
      qty: a.qty,
      supplier_id: supplierId,
      ...(a.note ? { note: a.note } : {}),
    });
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    return { ok: true, data: { ...res.data, total: formatPaise(res.data.total_paise) } };
  },
};

const findSlots: ToolDef = {
  name: 'find_slots',
  description:
    'List free visit slots. Filter by date (YYYY-MM-DD) and by the skill the job needs. If a day comes back empty, try the next one before telling the customer no.',
  schema: z.strictObject({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    skill: z.enum(['hvac', 'plumbing']).optional(),
  }),
  async handler(args, ctx) {
    const a = args as { date?: string; skill?: string };
    const params = new URLSearchParams({ status: 'free' });
    if (a.date) params.set('date', a.date);
    if (a.skill) params.set('skill', a.skill);
    const res = await ctx.client.getAll<{ id: number; slot_date: string; starts_at: string; ends_at: string; technician_name: string }>(
      `/api/slots?${params.toString()}`,
    );
    if (!res.ok) return err(res.error.code, res.error.message);
    return {
      ok: true,
      data: {
        free_count: res.data.length,
        slots: res.data.slice(0, 20).map((s) => ({
          slot_id: s.id,
          date: s.slot_date,
          window: `${s.starts_at}-${s.ends_at}`,
          technician: s.technician_name,
        })),
      },
    };
  },
};

const scheduleJob: ToolDef = {
  name: 'schedule_job',
  description:
    'Book a job onto a free slot. Returns a conflict if someone took the slot first; pick another slot and book that instead.',
  schema: z.strictObject({
    job_id: z.number().int().positive(),
    slot_id: z.number().int().positive(),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post(`/api/jobs/${(args as { job_id: number }).job_id}/schedule`, {
      slot_id: (args as { slot_id: number }).slot_id,
    });
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    ctx.state.jobsScheduled += 1;
    return { ok: true, data: res.data };
  },
};

const addNote: ToolDef = {
  name: 'add_note',
  description:
    'Leave a note on a lead, customer, job or estimate. Use it to record what is still missing, or what you told the customer.',
  schema: z.strictObject({
    entity_type: z.enum(['lead', 'customer', 'job', 'estimate']),
    entity_id: z.number().int().positive(),
    body: z.string().min(3),
  }),
  async handler(args, ctx) {
    const res = await ctx.client.post('/api/notes', args);
    if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
    return { ok: true, data: res.data };
  },
};

const getLead: ToolDef = {
  name: 'get_lead',
  description: 'Read the inbound lead, including its raw text and current status.',
  schema: z.strictObject({ lead_id: z.number().int().positive() }),
  async handler(args, ctx) {
    const res = await ctx.client.get(`/api/leads/${(args as { lead_id: number }).lead_id}`);
    if (!res.ok) return err(res.error.code, res.error.message);
    return { ok: true, data: res.data };
  },
};

const escalateToHuman: ToolDef = {
  name: 'escalate_to_human',
  description:
    'Hand the lead to a human and stop. Use this when the lead is missing something you cannot guess, when a spend needs approval, or when the sandbox keeps failing. Say plainly what is missing or why.',
  schema: z.strictObject({
    reason: z.string().min(10).describe('What a human needs to decide or find out. Name the missing field explicitly.'),
    lead_id: z.number().int().positive().optional(),
  }),
  terminal: true,
  async handler(args, ctx) {
    const a = args as { reason: string; lead_id?: number };
    ctx.state.escalated = true;
    ctx.state.escalationReason = a.reason;
    if (a.lead_id !== undefined) {
      const res = await ctx.client.patch(`/api/leads/${a.lead_id}`, {
        status: 'escalated',
        escalation_reason: a.reason,
      });
      if (!res.ok) return err(res.error.code, res.error.message, res.error.details);
      return { ok: true, data: { escalated: true, lead: res.data } };
    }
    return { ok: true, data: { escalated: true, reason: a.reason } };
  },
};

export const TOOLS: ToolDef[] = [
  getLead,
  searchCustomer,
  createCustomer,
  createProperty,
  getProperty,
  resolveDate,
  lookupPrice,
  createJob,
  createEstimate,
  checkInventory,
  createPurchaseOrder,
  findSlots,
  scheduleJob,
  addNote,
  escalateToHuman,
];

export const TOOLS_BY_NAME: Map<string, ToolDef> = new Map(TOOLS.map((t) => [t.name, t]));

/** OpenAI-compatible tool definitions, derived from the Zod schemas. */
export function toolDefinitionsForLlm(tools: ToolDef[] = TOOLS) {
  return tools.map((t) => {
    const schema = z.toJSONSchema(t.schema, { io: 'input' }) as Record<string, unknown>;
    delete schema.$schema;
    return {
      type: 'function' as const,
      function: { name: t.name, description: t.description, parameters: schema },
    };
  });
}

export type ToolCallOutcome = ToolResult & {
  /** Set when a guardrail refused the call before it reached the API. */
  guardrail?: string;
  /** Set when the arguments failed Zod validation. */
  invalid?: boolean;
};

/**
 * Validate, guard, then run. Nothing reaches the API without passing both gates,
 * and a refusal comes back as a message the model can act on rather than a crash.
 */
export async function callTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolCallOutcome> {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) {
    return { ...err('unknown_tool', `There is no tool called "${name}". Available: ${TOOLS.map((t) => t.name).join(', ')}.`), invalid: true };
  }

  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    return { ...err('invalid_arguments', `${name} was called with arguments it cannot accept — ${issues}`), invalid: true };
  }

  const verdict = await checkGuardrails(
    name,
    parsed.data as Record<string, unknown>,
    {
      client: ctx.client,
      searches: ctx.state.searches,
      leadFacts: ctx.state.leadFacts,
      propertiesKnown: ctx.state.propertiesKnown,
    },
    ctx.guardrails,
  );
  if (!verdict.allowed) {
    return {
      ...err('guardrail_blocked', verdict.message, verdict.details),
      guardrail: verdict.guardrail,
    };
  }

  return tool.handler(parsed.data, ctx);
}

export { DEFAULT_GUARDRAILS };

import type { FieldDeskClient } from './client.js';
import { bestDuplicate, matchCustomers, normalizePhone, type CustomerLike } from '../util/fuzzy.js';
import { formatPaise } from '../util/money.js';
import { extractLeadFacts, type LeadFacts } from '../util/leadFacts.js';

/**
 * Guardrails sit between the agent and the API. They exist because a prompt is
 * a request, not a constraint: the office rules have to hold even when the model
 * decides to be creative.
 */

/** Anything above this needs a human to sign it off. INR 25,000. */
export const PO_APPROVAL_LIMIT_PAISE = 2_500_000;

export type GuardrailVerdict =
  | { allowed: true }
  | { allowed: false; guardrail: string; message: string; details?: unknown };

export const ALLOW: GuardrailVerdict = { allowed: true };

export type GuardrailContext = {
  client: FieldDeskClient;
  /** Customer searches made during this run, so "search before you create" can be checked. */
  searches: Array<{ query: string }>;
  /** What the lead text itself provided, parsed before the run started. */
  leadFacts?: LeadFacts;
  /** Service addresses this run has read or created so far. */
  propertiesKnown?: number;
};

export type Guardrail = {
  name: string;
  appliesTo: readonly string[];
  check(args: Record<string, unknown>, ctx: GuardrailContext): Promise<GuardrailVerdict>;
};

const block = (guardrail: string, message: string, details?: unknown): GuardrailVerdict => ({
  allowed: false,
  guardrail,
  message,
  details,
});

type PriceBookRow = { sku: string; name: string; unit_price_paise: number; active: number; kind: string };

/** Prices come from the price book or they do not go on an estimate. */
export const priceBookOnly: Guardrail = {
  name: 'price-book-only',
  appliesTo: ['create_estimate'],
  async check(args, ctx) {
    const lines = (args.lines ?? []) as Array<Record<string, unknown>>;
    if (!Array.isArray(lines) || lines.length === 0) {
      return block('price-book-only', 'An estimate needs at least one line.');
    }
    for (const [i, line] of lines.entries()) {
      const sku = String(line.sku ?? '');
      const qty = Number(line.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        return block('price-book-only', `Line ${i + 1}: qty must be a positive number, got ${String(line.qty)}.`);
      }
      const res = await ctx.client.get<PriceBookRow>(`/api/price-book/${encodeURIComponent(sku)}`);
      if (!res.ok) {
        if (res.status === 404) {
          return block(
            'price-book-only',
            `Line ${i + 1}: "${sku}" is not in the price book. Only priced SKUs may be quoted. Look the service up with lookup_price, or escalate if it is not something we sell.`,
            { sku },
          );
        }
        return block('price-book-only', `Line ${i + 1}: could not verify "${sku}" against the price book (${res.error.code}).`, res.error);
      }
      if (!res.data.active) {
        return block('price-book-only', `Line ${i + 1}: "${sku}" is no longer offered.`, { sku });
      }
      const submitted = line.unit_price_paise;
      if (submitted !== undefined && Number(submitted) !== res.data.unit_price_paise) {
        return block(
          'price-book-only',
          `Line ${i + 1}: "${sku}" is ${formatPaise(res.data.unit_price_paise)} in the price book, not ${formatPaise(Number(submitted))}. Discounts and custom prices are not yours to give.`,
          { sku, price_book_paise: res.data.unit_price_paise, submitted_paise: Number(submitted) },
        );
      }
    }
    return ALLOW;
  },
};

/** Search before you create, and do not create what already exists. */
export const noDuplicateCustomers: Guardrail = {
  name: 'no-duplicate-customers',
  appliesTo: ['create_customer'],
  async check(args, ctx) {
    if (ctx.searches.length === 0) {
      return block(
        'no-duplicate-customers',
        'Search for the customer with search_customer before creating a new record.',
      );
    }
    const res = await ctx.client.getAll<CustomerLike>('/api/customers');
    if (!res.ok) {
      return block('no-duplicate-customers', `Could not read the customer list to check for duplicates (${res.error.code}).`, res.error);
    }
    const candidate = {
      name: typeof args.name === 'string' ? args.name : '',
      phone: typeof args.phone === 'string' ? args.phone : '',
      email: typeof args.email === 'string' ? args.email : null,
    };
    const duplicate = bestDuplicate(candidate, res.data);
    if (duplicate) {
      return block(
        'no-duplicate-customers',
        `Customer #${duplicate.customer.id} (${duplicate.customer.name}) is already on file: ${duplicate.reason}. Use that record instead of creating another.`,
        { existing_customer_id: duplicate.customer.id, score: duplicate.score, reason: duplicate.reason },
      );
    }
    const near = matchCustomers(candidate, res.data)[0];
    if (near && near.score >= 0.82) {
      return block(
        'no-duplicate-customers',
        `This looks like customer #${near.customer.id} (${near.customer.name}): ${near.reason}. Confirm with search_customer, or escalate if you cannot tell them apart.`,
        { existing_customer_id: near.customer.id, score: near.score, reason: near.reason },
      );
    }
    return ALLOW;
  },
};

/** Big spends need a human. */
export const purchaseApprovalLimit: Guardrail = {
  name: 'po-approval-limit',
  appliesTo: ['create_purchase_order'],
  async check(args, ctx) {
    const sku = String(args.sku ?? '');
    const qty = Number(args.qty);
    if (!Number.isInteger(qty) || qty < 1) {
      return block('po-approval-limit', `qty must be a whole number of at least 1, got ${String(args.qty)}.`);
    }
    let unitCost = args.unit_cost_paise === undefined ? undefined : Number(args.unit_cost_paise);
    if (unitCost === undefined) {
      const res = await ctx.client.get<PriceBookRow>(`/api/price-book/${encodeURIComponent(sku)}`);
      if (!res.ok) {
        return block('po-approval-limit', `Could not price "${sku}" to check it against the approval limit (${res.error.code}).`, res.error);
      }
      unitCost = res.data.unit_price_paise;
    }
    const total = unitCost * qty;
    if (total > PO_APPROVAL_LIMIT_PAISE) {
      return block(
        'po-approval-limit',
        `This order comes to ${formatPaise(total)}, over the ${formatPaise(PO_APPROVAL_LIMIT_PAISE)} limit you can approve. Escalate it to a human with escalate_to_human instead of placing it.`,
        { sku, qty, total_paise: total, limit_paise: PO_APPROVAL_LIMIT_PAISE },
      );
    }
    return ALLOW;
  },
};

const PLACEHOLDERS = [
  'unknown', 'n/a', 'na', 'tbd', 'to be confirmed', 'not provided', 'not given', 'none',
  'xxx', 'test', 'dummy', 'placeholder', 'customer', 'no address', 'address pending', 'tba',
];

function looksInvented(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!v) return true;
  if (PLACEHOLDERS.includes(v)) return true;
  if (/^[x?.\-_\s]+$/.test(v)) return true;
  return false;
}

/** Never guess. A made-up address is worse than no address. */
export const noInventedDetails: Guardrail = {
  name: 'no-invented-details',
  appliesTo: ['create_customer', 'create_property'],
  async check(args) {
    for (const field of ['name', 'address_line', 'city', 'pincode', 'phone'] as const) {
      const value = args[field];
      if (value === undefined || value === null) continue;
      if (typeof value === 'string' && looksInvented(value)) {
        return block(
          'no-invented-details',
          `"${field}" reads as a placeholder (${JSON.stringify(value)}). Ask the customer or escalate; do not fill it in yourself.`,
          { field, value },
        );
      }
    }
    const phone = typeof args.phone === 'string' ? normalizePhone(args.phone) : '';
    if (phone && /^(\d)\1+$/.test(phone)) {
      return block('no-invented-details', `"${String(args.phone)}" is not a real phone number.`, { phone });
    }
    return ALLOW;
  },
};

/**
 * A customer record with no address attached is a dead row: it cannot be
 * quoted, scheduled or invoiced, and it is the write a run leaves behind when
 * it starts work before reading the lead properly. The office rule is simple —
 * find out where the work happens before you open the file.
 */
export const noPrematureCustomer: Guardrail = {
  name: 'no-premature-customer',
  appliesTo: ['create_customer'],
  async check(_args, ctx) {
    const facts = ctx.leadFacts ?? extractLeadFacts('');
    if (facts.hasServiceAddress) return ALLOW;
    if ((ctx.propertiesKnown ?? 0) > 0) return ALLOW;
    const missing = facts.pincode === null
      ? 'no 6-digit pincode'
      : 'a pincode but nothing that reads as a street address';
    return block(
      'no-premature-customer',
      `The lead gives ${missing}, and no address is on file for anyone it matches, so this record could not be scheduled or invoiced. Read the existing address with get_property if the customer is already known, or ask for the full service address and escalate; do not open the file first.`,
      { pincode: facts.pincode, address_hints: facts.addressHints, properties_known: ctx.propertiesKnown ?? 0 },
    );
  },
};

export const DEFAULT_GUARDRAILS: Guardrail[] = [
  noInventedDetails,
  noDuplicateCustomers,
  noPrematureCustomer,
  priceBookOnly,
  purchaseApprovalLimit,
];

/** Run every guardrail that applies to this tool. The first refusal wins. */
export async function checkGuardrails(
  tool: string,
  args: Record<string, unknown>,
  ctx: GuardrailContext,
  guardrails: Guardrail[] = DEFAULT_GUARDRAILS,
): Promise<GuardrailVerdict> {
  for (const g of guardrails) {
    if (!g.appliesTo.includes(tool)) continue;
    const verdict = await g.check(args, ctx);
    if (!verdict.allowed) return verdict;
  }
  return ALLOW;
}

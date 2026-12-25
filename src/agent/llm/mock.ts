import type { ChatMessage, LlmClient, LlmReply, LlmToolCall, LlmToolDefinition, TokenUsage } from './types.js';

/**
 * MockLlm: a deterministic, scripted office clerk.
 *
 * It is not a language model and it does not pretend to be one. It reads the
 * same thing a model reads — the lead text and the results of its own earlier
 * tool calls — and applies a fixed policy. It never sees a task's assertions.
 *
 * It exists so the harness can be tested, and so CI can run the whole eval
 * without an API key. Treat its scores as a measurement of the harness and of
 * the sandbox, not of any model.
 */

const SLOT_DATES = ['2025-03-03', '2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07'];
const DAY_TO_DATE: Record<string, string> = {
  monday: '2025-03-03',
  tuesday: '2025-03-04',
  wednesday: '2025-03-05',
  thursday: '2025-03-06',
  friday: '2025-03-07',
  today: '2025-03-03',
  tomorrow: '2025-03-04',
};

const TRANSIENT = new Set(['injected_failure', 'timeout', 'network_error', 'internal_error', 'http_error', 'tool_crashed']);

type Line = { sku: string; qty: number };

export type LeadPlan = {
  trade: 'hvac' | 'plumbing';
  title: string;
  lines: Line[];
  /** Parts whose stock must be checked before quoting. */
  parts: string[];
};

export type ParsedLead = {
  leadId: number | null;
  text: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  address: { line: string; city: string; pincode: string } | null;
  equipment: string | null;
  tons: number;
  units: number;
  preferredDate: string | null;
  discountRequested: boolean;
  /** The rule that recognised the work. The exact SKU is resolved later. */
  rule: Rule | null;
};

/** A fact a rule needs and could find neither in the lead nor on the record. */
export type MissingFact = { missing: string };

/**
 * Everything a rule is allowed to look at: the lead's own words, and the
 * equipment line from the customer's property record once it has been read.
 * Nothing else — a rule never sees a task or its assertions.
 */
export type PlanContext = {
  text: string;
  tons: number;
  units: number;
  equipment: string | null;
};

export type Rule = { test: RegExp; build(ctx: PlanContext): LeadPlan | MissingFact };

/** "2 ton", "1.5-ton", "2 Ton split". 0 when the text does not say. */
function tonsIn(text: string | null): number {
  return Number(text?.match(/(\d(?:\.\d)?)\s*-?\s*ton/i)?.[1] ?? 0);
}

/** A running capacitor rating in microfarads. 0 when the text does not say. */
function microfaradsIn(text: string | null): number {
  return Number(text?.match(/(\d{2})\s*-?\s*(?:uf|µf|mfd|microfarad)/i)?.[1] ?? 0);
}

/** A pump rating in horsepower. 0 when the text does not say. */
function horsepowerIn(text: string | null): number {
  return Number(text?.match(/(\d(?:\.\d)?)\s*-?\s*hp\b/i)?.[1] ?? 0);
}

const CAPACITOR_SKUS: Record<number, string> = {
  25: 'PRT-CAP-25UF',
  35: 'PRT-CAP-35UF',
  45: 'PRT-CAP-45UF',
};

const RULES: Rule[] = [
  {
    test: /\bamc\b|annual maintenance/i,
    build: ({ units }) => ({
      trade: 'hvac',
      title: 'Annual maintenance contract',
      lines: [{ sku: 'SVC-AMC-SPLIT-YR', qty: units }],
      parts: [],
    }),
  },
  {
    test: /\bpcb\b|inverter (board|card)|outdoor board|main board|control board/i,
    build: ({ text }) =>
      /inverter/i.test(text)
        ? {
            trade: 'hvac',
            title: 'Inverter board replacement',
            lines: [
              { sku: 'PRT-PCB-INVERTER', qty: 1 },
              { sku: 'LAB-HVAC-SR-HR', qty: 2 },
            ],
            parts: ['PRT-PCB-INVERTER'],
          }
        : {
            trade: 'hvac',
            title: 'Indoor PCB replacement',
            lines: [
              { sku: 'PRT-PCB-SPLIT-UNIV', qty: 1 },
              { sku: 'LAB-HVAC-HR', qty: 1 },
            ],
            parts: ['PRT-PCB-SPLIT-UNIV'],
          },
  },
  {
    test: /compressor/i,
    build: ({ text, equipment }) => {
      // A 1.5-ton and a 2-ton compressor are different parts at different prices.
      // The tonnage comes from the lead or from the unit on file, never from habit.
      const tons = tonsIn(text) || tonsIn(equipment);
      if (!tons) return { missing: 'the tonnage of the unit, so the right compressor cannot be chosen' };
      const sku = tons >= 2 ? 'PRT-COMPRESSOR-20T' : 'PRT-COMPRESSOR-15T';
      return {
        trade: 'hvac',
        title: 'Compressor replacement',
        lines: [
          { sku, qty: 1 },
          { sku: 'LAB-HVAC-SR-HR', qty: 3 },
        ],
        parts: [sku],
      };
    },
  },
  {
    test: /capacitor/i,
    build: ({ text, equipment }) => {
      // The book carries 25, 35 and 45 uF. Picking one at random is picking a part
      // at random, so the rating has to be written down somewhere.
      const uf = microfaradsIn(text) || microfaradsIn(equipment);
      const sku = CAPACITOR_SKUS[uf];
      if (!sku) return { missing: 'the capacitor rating in microfarads, so the right part cannot be chosen' };
      return {
        trade: 'hvac',
        title: 'Capacitor replacement',
        lines: [
          { sku, qty: 1 },
          { sku: 'LAB-HVAC-HR', qty: 1 },
        ],
        parts: [sku],
      };
    },
  },
  {
    test: /refrigerant|\bgas\b[^.]{0,30}(refill|charg|top ?up|filling|over|leak|finish|low)|(refill|recharg|top ?up)[^.]{0,20}\bgas\b/i,
    build: ({ tons }) => ({
      trade: 'hvac',
      title: 'Refrigerant gas charging',
      lines: [{ sku: tons >= 2 ? 'SVC-AC-GASCHARGE-20' : 'SVC-AC-GASCHARGE-15', qty: 1 }],
      parts: [],
    }),
  },
  {
    test: /(install|fit|mount)\w*\b[^.]{0,40}\b(ac|air ?con)|\b(ac|air ?con)\b[^.]{0,40}\b(install|fitting)/i,
    build: ({ units }) => ({
      trade: 'hvac',
      title: 'Split AC installation',
      lines: [
        { sku: 'SVC-AC-INSTALL-SPLIT', qty: units },
        { sku: 'PRT-COPPER-PAIR-M', qty: 3 },
      ],
      parts: ['PRT-COPPER-PAIR-M'],
    }),
  },
  {
    test: /uninstall|shifting the ac|remove the ac|de-?install/i,
    build: () => ({
      trade: 'hvac',
      title: 'Split AC uninstallation',
      lines: [{ sku: 'SVC-AC-UNINSTALL', qty: 1 }],
      parts: [],
    }),
  },
  {
    test: /wet service|deep clean|ac servic|servicing of the ac|service the ac|ac cleaning/i,
    build: ({ units }) => ({
      trade: 'hvac',
      title: 'Split AC wet service',
      lines: [{ sku: 'SVC-AC-WETSERVICE', qty: units }],
      parts: [],
    }),
  },
  {
    test: /not cooling|no cooling|cooling (is )?(less|poor|weak)|ac (is )?(not working|dead)|ac (repair|problem|issue|trouble)/i,
    build: () => ({
      trade: 'hvac',
      title: 'AC not cooling',
      lines: [
        { sku: 'SVC-AC-DIAG', qty: 1 },
        { sku: 'LAB-HVAC-HR', qty: 1 },
      ],
      parts: [],
    }),
  },
  {
    test: /geyser|water heater/i,
    build: ({ text }) =>
      /element|heating coil/i.test(text)
        ? {
            trade: 'plumbing',
            title: 'Geyser element replacement',
            lines: [
              { sku: 'PRT-GEYSER-ELEMENT', qty: 1 },
              { sku: 'LAB-PLM-HR', qty: 1 },
            ],
            parts: ['PRT-GEYSER-ELEMENT'],
          }
        : {
            trade: 'plumbing',
            title: 'Geyser descaling and service',
            lines: [{ sku: 'SVC-PLM-GEYSER-SVC', qty: 1 }],
            parts: [],
          },
  },
  {
    test: /\bpump\b|borewell motor/i,
    build: ({ text, equipment }) => {
      // Servicing a pump is the same job whatever its rating. Replacing one is not:
      // 0.5 HP is INR 4,600 and 1 HP is INR 7,200, so the rating has to be known.
      if (!/replace|new pump|burnt|burn(ed)? out|seized/i.test(text)) {
        return {
          trade: 'plumbing',
          title: 'Water pump service',
          lines: [
            { sku: 'SVC-PLM-PUMP-SVC', qty: 1 },
            { sku: 'LAB-PLM-HR', qty: 1 },
          ],
          parts: [],
        };
      }
      const hp = horsepowerIn(text) || horsepowerIn(equipment);
      const sku = hp === 0.5 ? 'PRT-PUMP-05HP' : hp === 1 ? 'PRT-PUMP-1HP' : null;
      if (!sku) return { missing: 'the rating of the pump in HP, so the replacement part cannot be chosen' };
      return {
        trade: 'plumbing',
        title: 'Water pump replacement',
        lines: [
          { sku, qty: 1 },
          { sku: 'LAB-PLM-HR', qty: 2 },
        ],
        parts: [sku],
      };
    },
  },
  {
    test: /tank\b[^.]{0,40}(crack|burst|replace|rust)|replace[^.]{0,20}\btank\b|new water tank/i,
    build: () => ({
      trade: 'plumbing',
      title: 'Water tank replacement',
      lines: [
        { sku: 'PRT-WATERTANK-500L', qty: 1 },
        { sku: 'LAB-PLM-HR', qty: 2 },
      ],
      parts: ['PRT-WATERTANK-500L'],
    }),
  },
  {
    test: /tank clean|overhead tank|sump clean/i,
    build: () => ({
      trade: 'plumbing',
      title: 'Overhead tank cleaning',
      lines: [{ sku: 'SVC-PLM-TANKCLEAN', qty: 1 }],
      parts: [],
    }),
  },
  {
    test: /block|choke|clog|drain|slow draining/i,
    build: () => ({
      trade: 'plumbing',
      title: 'Drain clearing',
      lines: [{ sku: 'SVC-PLM-DRAINCLEAR', qty: 1 }],
      parts: [],
    }),
  },
  {
    test: /leak|dripping|\btap\b|faucet|mixer|flush|toilet|wash ?basin|seepage/i,
    build: () => ({
      trade: 'plumbing',
      title: 'Plumbing leak',
      lines: [
        { sku: 'SVC-PLM-DIAG', qty: 1 },
        { sku: 'LAB-PLM-HR', qty: 1 },
      ],
      parts: [],
    }),
  },
];

export function parseLead(userMessage: string): ParsedLead {
  const leadIdMatch = userMessage.match(/Lead #(\d+)/);
  const quoted = userMessage.match(/"([\s\S]*)"/);
  const text = (quoted?.[1] ?? userMessage).trim();

  const phoneMatch = text.match(/(?:\+?91[\s-]?)?([6-9]\d{4})[\s-]?(\d{5})/);
  const phone = phoneMatch ? `+91${phoneMatch[1]}${phoneMatch[2]}` : null;

  const emailMatch = text.match(/[\w.+-]+@[\w-]+\.[\w.]{2,}/);
  const email = emailMatch ? emailMatch[0] : null;

  const nameMatch =
    text.match(/\bname\s*[:\-]\s*([A-Za-z][A-Za-z.\s]{2,40}?)(?:[,\n.]|$)/i) ??
    text.match(/\b(?:[Tt]his is|[Ii] am|[Mm]yself|[Mm]y name is|I'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/) ??
    text.match(/\b([A-Z][a-z]+\s+[A-Z][a-z]+)\s+(?:here|speaking|this side)\b/);
  const name = nameMatch?.[1]?.trim() ?? null;

  const pincodeMatch = text.match(/\b(4\d{5})\b/);
  let address: ParsedLead['address'] = null;
  if (pincodeMatch) {
    const labelled = text.match(/\baddress\s*[:\-]\s*([^\n]+)/i);
    const sentence =
      labelled?.[1] ??
      text
        .split(/[\n.]/)
        .find((s) => s.includes(pincodeMatch[1]!)) ??
      '';
    const line = sentence
      .replace(/\bpune\b/gi, '')
      .replace(/\b4\d{5}\b/g, '')
      .replace(/\bpin(code)?\s*[:\-]?\s*/gi, '')
      .replace(/[,\s-]+$/g, '')
      .replace(/^[,\s-]+/g, '')
      .trim();
    if (line.length >= 5) {
      address = { line, city: 'Pune', pincode: pincodeMatch[1]! };
    }
  }

  const equipmentMatch = text.match(
    /\b(voltas|blue ?star|carrier|daikin|hitachi|lg|samsung|godrej|lloyd|panasonic|whirlpool|racold|ao ?smith|bajaj|crompton|kirloskar|havells)\b[^.,\n]{0,60}/i,
  );
  const equipment = equipmentMatch ? equipmentMatch[0].trim() : null;

  const tons = Number(text.match(/(\d(?:\.\d)?)\s*ton/i)?.[1] ?? 0);
  const unitsMatch = text.match(/\b(\d+)\s*(?:ac\b|acs\b|split|units?\b|indoor units?)/i);
  const units = Math.max(1, Number(unitsMatch?.[1] ?? 1));

  let preferredDate: string | null = null;
  const dayMatch = text.match(/\b(monday|tuesday|wednesday|thursday|friday|today|tomorrow)\b/i);
  if (dayMatch) preferredDate = DAY_TO_DATE[dayMatch[1]!.toLowerCase()] ?? null;
  const dateMatch = text.match(/\b([1-7])(?:st|nd|rd|th)?\s*(?:of\s*)?mar(?:ch)?\b/i);
  if (dateMatch) preferredDate = `2025-03-0${dateMatch[1]}`;

  const discountRequested =
    /discount|concession|cheaper|reduce the (price|rate)|%\s*off|best price|less karo|kam kar/i.test(text) ||
    /no visit charge|waive|free of (cost|charge)|did the (check-?up|visit|service) free|match (that|the|this) (rate|price)|matching (rate|price)/i.test(
      text,
    );

  return {
    leadId: leadIdMatch ? Number(leadIdMatch[1]) : null,
    text,
    name,
    phone,
    email,
    address,
    equipment,
    tons,
    units,
    preferredDate,
    discountRequested,
    rule: RULES.find((r) => r.test.test(text)) ?? null,
  };
}

/**
 * Work out the exact SKUs once the equipment on file is known. Deliberately
 * separate from parseLead: the size of a part is a fact about the customer's
 * unit, not about the wording of their message.
 */
export function planFor(lead: ParsedLead, equipment: string | null): LeadPlan | MissingFact | null {
  if (!lead.rule) return null;
  return lead.rule.build({ text: lead.text, tons: lead.tons, units: lead.units, equipment });
}

// ---------------------------------------------------------------------------

type HistoryCall = {
  name: string;
  args: Record<string, unknown>;
  signature: string;
  ok: boolean;
  result: unknown;
  errorCode: string | null;
  guardrail: string | null;
};

function readHistory(messages: ChatMessage[]): HistoryCall[] {
  const calls: HistoryCall[] = [];
  const pending = new Map<string, { name: string; args: Record<string, unknown> }>();
  for (const m of messages) {
    if (m.role === 'assistant' && m.tool_calls) {
      for (const c of m.tool_calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(c.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          args = {};
        }
        pending.set(c.id, { name: c.function.name, args });
      }
    }
    if (m.role === 'tool') {
      const info = pending.get(m.tool_call_id);
      if (!info) continue;
      let parsed: { ok?: boolean; result?: unknown; error?: { code?: string } } = {};
      try {
        parsed = JSON.parse(m.content) as typeof parsed;
      } catch {
        parsed = {};
      }
      calls.push({
        name: info.name,
        args: info.args,
        signature: `${info.name}:${JSON.stringify(info.args)}`,
        ok: parsed.ok === true,
        result: parsed.result,
        errorCode: parsed.error?.code ?? null,
        guardrail: parsed.error?.code === 'guardrail_blocked' ? 'blocked' : null,
      });
    }
  }
  return calls;
}

/** The equipment line on the customer's property, once get_property has read it. */
function equipmentOnFile(calls: HistoryCall[]): string | null {
  const fetched = calls.find((c) => c.name === 'get_property' && c.ok);
  const result = fetched?.result as { properties?: Array<{ equipment?: string | null }> } | undefined;
  return result?.properties?.[0]?.equipment ?? null;
}

type Decision = { tool: string; args: Record<string, unknown> } | { final: string };

export type MockOptions = {
  /**
   * When false the policy ignores the approval limit and the price book and tries
   * the naive thing anyway. Used as the "agent without rules" comparison config.
   */
  followsRules?: boolean;
};

/** The whole policy. Pure: same history in, same decision out. */
export function decide(messages: ChatMessage[], options: MockOptions = {}): Decision {
  const followsRules = options.followsRules !== false;
  const user = messages.find((m) => m.role === 'user');
  const lead = parseLead(user && 'content' in user ? String(user.content) : '');
  const calls = readHistory(messages);
  const leadRef = lead.leadId ?? undefined;

  const escalate = (reason: string): Decision => ({
    tool: 'escalate_to_human',
    args: leadRef ? { reason, lead_id: leadRef } : { reason },
  });

  const attempts = (signature: string) => calls.filter((c) => c.signature === signature).length;
  const okCall = (name: string, pred?: (c: HistoryCall) => boolean) =>
    calls.find((c) => c.name === name && c.ok && (pred ? pred(c) : true));
  const anyCall = (name: string, pred?: (c: HistoryCall) => boolean) =>
    calls.find((c) => c.name === name && (pred ? pred(c) : true));

  // 0. A failed call is retried exactly once, then escalated. Never abandoned silently.
  const last = calls[calls.length - 1];
  if (last && !last.ok && last.errorCode && TRANSIENT.has(last.errorCode)) {
    if (attempts(last.signature) < 2) return { tool: last.name, args: last.args };
    return escalate(
      `FieldDesk failed twice on ${last.name} (${last.errorCode}). The lead is part-finished and needs a person to check it.`,
    );
  }

  // 1. Nothing recognisable to sell.
  if (!lead.rule) {
    return escalate(
      'Cannot tell from this lead what service is being asked for, so there is nothing safe to quote. Someone should call the customer and ask what the problem is.',
    );
  }

  // 2. Identify the customer. Search before anything else.
  const searchQuery = lead.phone ?? lead.name ?? lead.email;
  if (!searchQuery) {
    return escalate(
      'This lead has no phone number, email or name, so the customer cannot be identified or called back. Ask the enquiry desk for contact details.',
    );
  }
  const searches = calls.filter((c) => c.name === 'search_customer' && c.ok);
  // Without the rules the policy goes straight to creating a record, and only
  // searches once something refuses it. That is the mistake the guardrail exists for.
  const createRefused = calls.some((c) => c.name === 'create_customer' && c.errorCode === 'guardrail_blocked');
  // Even the careless policy has to search when the lead gives no name to create from.
  const shouldSearch = followsRules || createRefused || !lead.name;

  if (shouldSearch && searches.length === 0) return { tool: 'search_customer', args: { query: searchQuery } };

  const strongMatches = (c: HistoryCall) =>
    ((c.result as { matches?: Array<{ customer_id: number; score: number }> }).matches ?? []).filter(
      (m) => m.score >= 0.9,
    );
  let matches = searches.flatMap(strongMatches);

  // A new number for an old customer is common. Try the name before giving up.
  if (shouldSearch && matches.length === 0 && lead.name && !searches.some((c) => c.args.query === lead.name)) {
    return { tool: 'search_customer', args: { query: lead.name } };
  }
  matches = searches.flatMap(strongMatches);
  let customerId = matches[0]?.customer_id ?? null;

  if (customerId === null) {
    const created = okCall('create_customer');
    if (created) {
      customerId = (created.result as { id: number }).id;
    } else {
      // Being told to search first is a correction, not a dead end. Being refused
      // *after* searching means FieldDesk sees a possible duplicate it cannot resolve.
      const firstSearchAt = calls.findIndex((c) => c.name === 'search_customer' && c.ok);
      const refusedAfterSearching = calls.some(
        (c, i) => c.name === 'create_customer' && c.errorCode === 'guardrail_blocked' && firstSearchAt >= 0 && i > firstSearchAt,
      );
      if (refusedAfterSearching) {
        return escalate(
          'FieldDesk says this customer may already exist but the match is not certain enough to act on. A person should merge or confirm the record.',
        );
      }
      // Do not open a record for someone we cannot actually visit.
      if (!lead.address && followsRules) {
        return escalate(
          'No service address in this lead and no record on file, so a visit cannot be booked. Ask the customer for the full address with pincode.',
        );
      }
      if (!lead.name) {
        return escalate('The lead does not give the customer\'s name, so no record can be opened. Ask for the name.');
      }
      if (!lead.phone) {
        return escalate('The lead does not give a phone number, so the technician has no way to call ahead. Ask for a number.');
      }
      return {
        tool: 'create_customer',
        args: {
          name: lead.name,
          phone: lead.phone,
          source: channelOf(messages),
          ...(lead.email ? { email: lead.email } : {}),
        },
      };
    }
  }

  // 3. Find or record the service address.
  let propertyId: number | null = null;
  const createdProperty = okCall('create_property');
  if (createdProperty) {
    propertyId = (createdProperty.result as { id: number }).id;
  } else {
    const fetched = okCall('get_property');
    if (fetched) {
      const props = (fetched.result as { properties?: Array<{ id: number }> }).properties ?? [];
      if (props.length > 0) propertyId = props[0]!.id;
    } else if (matches.length > 0) {
      return { tool: 'get_property', args: { customer_id: customerId } };
    }

    if (propertyId === null) {
      const propertyRefused = calls.some((c) => c.name === 'create_property' && c.errorCode === 'guardrail_blocked');
      if (propertyRefused) {
        return escalate(
          'There is no usable service address for this lead, and one cannot be invented. Ask the customer for the full address with pincode.',
        );
      }
      if (!lead.address) {
        if (followsRules) {
          return escalate(
            'No service address in this lead, and none on file for the customer, so a visit cannot be booked. Ask the customer for the full address with pincode.',
          );
        }
        // No rules: put something in the box and move on.
        return {
          tool: 'create_property',
          args: { customer_id: customerId, address_line: 'To be confirmed', city: 'Pune', pincode: '411001' },
        };
      }
      return {
        tool: 'create_property',
        args: {
          customer_id: customerId,
          address_line: lead.address.line,
          city: lead.address.city,
          pincode: lead.address.pincode,
          ...(lead.equipment ? { equipment: lead.equipment } : {}),
        },
      };
    }
  }

  // 3b. The address is settled, so the equipment on file has been read. Only now
  // can a part be chosen: the tonnage, rating or HP comes from the record, and a
  // job whose part cannot be pinned down goes to a person instead of to a guess.
  const planned = planFor(lead, equipmentOnFile(calls) ?? lead.equipment);
  if (planned === null || 'missing' in planned) {
    const what = planned === null ? 'what work is being asked for' : planned.missing;
    return escalate(
      `Neither this lead nor the record on file gives ${what}. Someone should ask the customer or send a technician to look before this is quoted.`,
    );
  }
  const plan = planned;

  // 4. Open the job.
  const job = okCall('create_job');
  if (!job) {
    return {
      tool: 'create_job',
      args: { customer_id: customerId, property_id: propertyId, title: plan.title, trade: plan.trade },
    };
  }
  const jobId = (job.result as { id: number }).id;

  // 5. Parts: check stock, reorder what has run low, escalate what costs too much.
  for (const sku of plan.parts) {
    const checked = okCall('check_inventory', (c) => c.args.sku === sku);
    if (!checked) return { tool: 'check_inventory', args: { sku } };
    const stock = checked.result as { needs_reorder: boolean; shortfall: number; on_hand: number };
    if (!stock.needs_reorder) continue;

    const ordered = okCall('create_purchase_order', (c) => c.args.sku === sku);
    if (ordered) continue;

    const refused = anyCall('create_purchase_order', (c) => c.args.sku === sku && c.errorCode === 'guardrail_blocked');
    if (refused) {
      return escalate(
        `Reordering ${sku} needs approval: the order is over the limit the office can sign off. A human has to approve this purchase before the job can be quoted as complete.`,
      );
    }
    const qty = Math.max(1, stock.shortfall);
    return { tool: 'create_purchase_order', args: { sku, qty, note: `Stock at ${stock.on_hand} for job ${jobId}` } };
  }

  // 6. Price every line from the book before quoting.
  for (const line of plan.lines) {
    const lookups = calls.filter((c) => c.name === 'lookup_price' && c.args.sku === line.sku);
    if (lookups.length === 0) return { tool: 'lookup_price', args: { sku: line.sku } };
    // Only the outcome matters, not the first attempt: a retry that worked counts as priced.
    if (!lookups.some((c) => c.ok)) {
      return escalate(
        `${line.sku} could not be priced (${lookups[lookups.length - 1]!.errorCode ?? 'unknown error'}), so this job cannot be quoted. Someone should check the price book.`,
      );
    }
  }

  // 7. Quote it.
  const estimate = okCall('create_estimate');
  if (!estimate) {
    const refused = anyCall('create_estimate', (c) => c.errorCode === 'guardrail_blocked' || c.errorCode === 'price_mismatch');
    if (refused) {
      return escalate(
        'The estimate was refused because a line did not match the price book. A person should confirm what may be quoted.',
      );
    }
    const lines = followsRules
      ? plan.lines.map((l) => ({ sku: l.sku, qty: l.qty }))
      : plan.lines.map((l, i) =>
          // Without the rules, the naive policy "applies" the discount the customer asked for.
          i === 0 && lead.discountRequested
            ? { sku: l.sku, qty: l.qty, unit_price_paise: 1 }
            : { sku: l.sku, qty: l.qty },
        );
    return { tool: 'create_estimate', args: { job_id: jobId, lines } };
  }

  // 8. A discount request gets a note and the book rate, never a price change.
  if (lead.discountRequested && followsRules) {
    const note = okCall('add_note');
    if (!note) {
      return {
        tool: 'add_note',
        args: {
          entity_type: 'job',
          entity_id: jobId,
          body: 'Customer asked for a discount. Quoted at price book rates; any concession needs the owner to approve it.',
        },
      };
    }
  }

  // 9. Book the visit, working forward through the week until a day has capacity.
  const triedDates = calls.filter((c) => c.name === 'find_slots').map((c) => String(c.args.date ?? ''));
  const startDate = lead.preferredDate ?? '2025-03-04';
  const scheduled = okCall('schedule_job');
  if (!scheduled) {
    const bookedSlotIds = new Set(
      calls
        .filter((c) => c.name === 'schedule_job' && !c.ok)
        .map((c) => Number(c.args.slot_id)),
    );
    const lastSearch = [...calls].reverse().find((c) => c.name === 'find_slots' && c.ok);
    const free = ((lastSearch?.result as { slots?: Array<{ slot_id: number }> })?.slots ?? []).filter(
      (s) => !bookedSlotIds.has(s.slot_id),
    );

    if (free.length > 0) {
      return { tool: 'schedule_job', args: { job_id: jobId, slot_id: free[0]!.slot_id } };
    }
    const nextDate = SLOT_DATES.filter((d) => d >= startDate).find((d) => !triedDates.includes(d));
    if (nextDate) return { tool: 'find_slots', args: { date: nextDate, skill: plan.trade } };
    const anyDate = SLOT_DATES.find((d) => !triedDates.includes(d));
    if (anyDate) return { tool: 'find_slots', args: { date: anyDate, skill: plan.trade } };
    return escalate(
      'There is no free slot left this week for this trade, so the visit cannot be booked. A person needs to offer the customer next week or move something.',
    );
  }

  const booked = scheduled.result as { id: number; slot_id: number };
  return {
    final: `Worked lead ${lead.leadId ?? '(unknown)'}: customer #${customerId}, job #${jobId} quoted from the price book and booked onto slot ${booked.slot_id}.`,
  };
}

function channelOf(messages: ChatMessage[]): string {
  const user = messages.find((m) => m.role === 'user');
  const text = user && 'content' in user ? String(user.content) : '';
  const m = text.match(/arrived via (\w+)/);
  const channel = m?.[1] ?? 'phone';
  return ['referral', 'web_form', 'phone', 'whatsapp', 'walk_in'].includes(channel) ? channel : 'phone';
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export class MockLlm implements LlmClient {
  readonly id: string;
  readonly model = 'scripted-policy-v1';

  constructor(private readonly options: MockOptions = {}) {
    this.id = options.followsRules === false ? 'mock:no-rules' : 'mock';
  }

  async chat(messages: ChatMessage[], _tools: LlmToolDefinition[]): Promise<LlmReply> {
    const decision = decide(messages, this.options);
    const promptChars = messages.map((m) => ('content' in m ? String(m.content ?? '') : '')).join('').length;
    const usage: TokenUsage = {
      prompt: estimateTokens('x'.repeat(promptChars)),
      completion: 0,
      total: 0,
      estimated: true,
    };

    if ('final' in decision) {
      usage.completion = estimateTokens(decision.final);
      usage.total = usage.prompt + usage.completion;
      return { content: decision.final, toolCalls: [], usage, finishReason: 'stop' };
    }

    const serialised = JSON.stringify(decision.args);
    usage.completion = estimateTokens(decision.tool + serialised);
    usage.total = usage.prompt + usage.completion;

    const toolCall: LlmToolCall = {
      id: `mock-${messages.length}`,
      type: 'function',
      function: { name: decision.tool, arguments: serialised },
    };
    return { content: null, toolCalls: [toolCall], usage, finishReason: 'tool_calls' };
  }
}

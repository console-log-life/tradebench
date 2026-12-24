/**
 * What the lead itself actually told us.
 *
 * Built once at the start of a run and then read by the guardrails, so that
 * "do we know where this work happens?" is answered from the customer's own
 * words rather than from whatever the agent has talked itself into by step 4.
 */

export type LeadFacts = {
  /** A 6-digit pincode found in the text, if any. Dispatch cannot route without one. */
  pincode: string | null;
  /** True when the text carries an address we could actually send a van to. */
  hasServiceAddress: boolean;
  /** Phone-shaped number, normalised to its last 10 digits. */
  phone: string | null;
  /** Words that look like address detail, for the refusal message. */
  addressHints: string[];
};

const ADDRESS_HINTS = [
  'address', 'flat', 'house', 'plot', 'building', 'tower', 'towers', 'apartment', 'apartments',
  'society', 'residency', 'enclave', 'colony', 'nagar', 'wadi', 'peth', 'road', 'rd', 'street',
  'lane', 'marg', 'chowk', 'sector', 'block', 'floor', 'shop', 'office', 'bungalow', 'villa',
];

/** Last ten digits, so +91-98220 11045 and 09822011045 are the same number. */
function phoneDigits(text: string): string | null {
  const runs = text.match(/\+?\d[\d\s().-]{7,}\d/g) ?? [];
  for (const run of runs) {
    const digits = run.replace(/\D/g, '');
    if (digits.length >= 10) return digits.slice(-10);
  }
  return null;
}

export function extractLeadFacts(rawText: string): LeadFacts {
  const text = rawText ?? '';
  const lower = text.toLowerCase();

  // A 6-digit run that is not part of a longer number: phone digits never match.
  const pin = text.match(/(?<!\d)([1-9]\d{5})(?!\d)/);
  const pincode = pin ? (pin[1] as string) : null;

  const addressHints = ADDRESS_HINTS.filter((h) => new RegExp(`\\b${h}\\b`).test(lower));

  return {
    pincode,
    // A locality with no pincode is how a van ends up in the wrong Kothrud.
    hasServiceAddress: pincode !== null && addressHints.length > 0,
    phone: phoneDigits(text),
    addressHints,
  };
}

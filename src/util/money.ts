/** Money helpers. Everything inside FieldDesk is integer paise; rupees exist only for display. */

export const PAISE_PER_RUPEE = 100;

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * PAISE_PER_RUPEE);
}

export function paiseToRupees(paise: number): number {
  return paise / PAISE_PER_RUPEE;
}

/** "INR 1,234.50" — the form used in API responses and agent-visible text. */
export function formatPaise(paise: number): string {
  const rupees = paiseToRupees(paise);
  return `INR ${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** GST on services for this trade, in basis points. 18% is what the real books use. */
export const TAX_BPS = 1800;

export function taxOn(subtotalPaise: number): number {
  return Math.round((subtotalPaise * TAX_BPS) / 10_000);
}

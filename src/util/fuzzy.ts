/**
 * Duplicate-customer matching.
 *
 * Small trade businesses accumulate the same person three times over: once from
 * a missed call, once from WhatsApp, once from the website with a typo in the
 * surname. The agent must find the existing record before it creates a new one,
 * so this needs to be forgiving about formatting and about spelling, without
 * being so forgiving that two different Patils collapse into one.
 */

export type CustomerLike = {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
};

export type MatchCandidate = {
  customer: CustomerLike;
  score: number;
  reason: string;
};

/** Indian mobile numbers arrive as +91…, 0…, with spaces, with dashes. Compare the last 10 digits. */
export function normalizePhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D+/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

/** Lowercase, strip honorifics and punctuation, collapse whitespace. */
export function normalizeName(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr|shri|smt|sri)\.?\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    prev = row;
  }
  return prev[b.length]!;
}

/** 1 for identical strings, 0 for nothing in common. */
export function similarity(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const longest = Math.max(a.length, b.length);
  return (longest - levenshtein(a, b)) / longest;
}

/**
 * Name similarity that ignores word order and tolerates a missing middle name,
 * so "Deshpande Rohit" and "Rohit M Deshpande" still look like one person.
 */
export function nameSimilarity(a: string, b: string): number {
  const an = normalizeName(a);
  const bn = normalizeName(b);
  if (!an || !bn) return 0;
  if (an === bn) return 1;

  const aTokens = an.split(' ').filter(Boolean);
  const bTokens = bn.split(' ').filter(Boolean);
  const [short, long] = aTokens.length <= bTokens.length ? [aTokens, bTokens] : [bTokens, aTokens];

  // Greedily pair each token of the shorter name with its best match in the longer one.
  const taken = new Set<number>();
  let totalScore = 0;
  for (const token of short) {
    let best = 0;
    let bestIdx = -1;
    long.forEach((other, idx) => {
      if (taken.has(idx)) return;
      const s = similarity(token, other);
      if (s > best) {
        best = s;
        bestIdx = idx;
      }
    });
    if (bestIdx >= 0) taken.add(bestIdx);
    totalScore += best;
  }
  const paired = totalScore / short.length;
  // Extra words in the longer name are mild evidence against a match, not proof.
  const lengthPenalty = (long.length - short.length) * 0.08;
  return Math.max(0, paired - lengthPenalty);
}

export const DUPLICATE_THRESHOLD = 0.9;

/**
 * Score every existing customer against an inbound one, best first.
 * A shared phone number or email address is treated as the same person.
 */
export function matchCustomers(
  candidate: { name?: string | null; phone?: string | null; email?: string | null },
  existing: CustomerLike[],
): MatchCandidate[] {
  const phone = normalizePhone(candidate.phone);
  const email = normalizeEmail(candidate.email);
  const out: MatchCandidate[] = [];

  for (const c of existing) {
    const phoneMatch = phone.length >= 10 && normalizePhone(c.phone) === phone;
    const emailMatch = email.length > 3 && normalizeEmail(c.email) === email;
    const nameScore = candidate.name ? nameSimilarity(candidate.name, c.name) : 0;

    if (phoneMatch) {
      out.push({ customer: c, score: 1, reason: `same phone number (${c.phone})` });
      continue;
    }
    if (emailMatch) {
      out.push({ customer: c, score: 0.95, reason: `same email address (${c.email})` });
      continue;
    }
    if (nameScore >= DUPLICATE_THRESHOLD) {
      out.push({ customer: c, score: nameScore, reason: `near-identical name ("${c.name}")` });
      continue;
    }
    if (nameScore >= 0.72) {
      out.push({ customer: c, score: nameScore, reason: `similar name ("${c.name}")` });
    }
  }

  return out.sort((a, b) => b.score - a.score);
}

export function bestDuplicate(
  candidate: { name?: string | null; phone?: string | null; email?: string | null },
  existing: CustomerLike[],
): MatchCandidate | undefined {
  const top = matchCustomers(candidate, existing)[0];
  return top && top.score >= DUPLICATE_THRESHOLD ? top : undefined;
}

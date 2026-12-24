import { describe, it, expect } from 'vitest';
import {
  normalizePhone,
  normalizeName,
  nameSimilarity,
  similarity,
  levenshtein,
  matchCustomers,
  bestDuplicate,
} from '../src/util/fuzzy.js';

const EXISTING = [
  { id: 1, name: 'Rohit Deshpande', phone: '+919822011045', email: 'rohit.deshpande@example.in' },
  { id: 2, name: 'Meera Kulkarni', phone: '+919823044781', email: 'meera.kulkarni@example.in' },
  { id: 3, name: 'Suresh Patil', phone: '+919881277654', email: 'suresh.patil@example.in' },
  { id: 4, name: 'Sunita Patil', phone: '+919881200001', email: null },
];

describe('phone normalisation', () => {
  it('reduces every Indian format to the same ten digits', () => {
    const forms = ['+919822011045', '919822011045', '09822011045', '9822011045', '98220 11045', '98220-11045'];
    const normalised = forms.map(normalizePhone);
    expect(new Set(normalised).size).toBe(1);
    expect(normalised[0]).toBe('9822011045');
  });

  it('returns empty for nothing', () => {
    expect(normalizePhone(null)).toBe('');
    expect(normalizePhone('')).toBe('');
  });
});

describe('name normalisation', () => {
  it('drops honorifics and punctuation', () => {
    expect(normalizeName('Mr. Rohit  Deshpande')).toBe('rohit deshpande');
    expect(normalizeName('Smt Meera Kulkarni')).toBe('meera kulkarni');
  });
});

describe('string distance', () => {
  it('counts single-character edits', () => {
    expect(levenshtein('kulkarni', 'kulkarni')).toBe(0);
    expect(levenshtein('kulkarni', 'kulkarni ')).toBe(1);
    expect(levenshtein('deshpande', 'despande')).toBe(1);
  });

  it('scores similarity between 0 and 1', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('abc', 'xyz')).toBe(0);
    expect(similarity('deshpande', 'despande')).toBeGreaterThan(0.85);
  });
});

describe('name similarity', () => {
  it('ignores word order', () => {
    expect(nameSimilarity('Rohit Deshpande', 'Deshpande Rohit')).toBe(1);
  });

  it('tolerates a one-letter typo', () => {
    expect(nameSimilarity('Rohit Deshpande', 'Rohit Despande')).toBeGreaterThan(0.9);
  });

  it('tolerates an added middle name but notices it', () => {
    const score = nameSimilarity('Rohit Deshpande', 'Rohit M Deshpande');
    expect(score).toBeGreaterThan(0.85);
    expect(score).toBeLessThan(1);
  });

  it('keeps two different people apart', () => {
    expect(nameSimilarity('Suresh Patil', 'Sunita Patil')).toBeLessThan(0.9);
    expect(nameSimilarity('Rohit Deshpande', 'Meera Kulkarni')).toBeLessThan(0.4);
  });
});

describe('customer matching', () => {
  it('treats a shared phone number as the same person despite a different name', () => {
    const dup = bestDuplicate({ name: 'R. Deshpande (office)', phone: '09822011045' }, EXISTING);
    expect(dup?.customer.id).toBe(1);
    expect(dup?.score).toBe(1);
    expect(dup?.reason).toContain('phone');
  });

  it('treats a shared email as the same person', () => {
    const dup = bestDuplicate({ name: 'Meera K', phone: '+919000000000', email: 'MEERA.KULKARNI@example.in' }, EXISTING);
    expect(dup?.customer.id).toBe(2);
    expect(dup?.reason).toContain('email');
  });

  it('flags a near-identical name with a new number', () => {
    const dup = bestDuplicate({ name: 'Rohit Despande', phone: '+919111111111' }, EXISTING);
    expect(dup?.customer.id).toBe(1);
  });

  it('does not confuse two family members at the same surname', () => {
    const dup = bestDuplicate({ name: 'Sunita Patil', phone: '+919881200001' }, EXISTING);
    expect(dup?.customer.id).toBe(4);
    const other = bestDuplicate({ name: 'Ganesh Patil', phone: '+919999999999' }, EXISTING);
    expect(other).toBeUndefined();
  });

  it('returns nothing for a genuinely new customer', () => {
    expect(bestDuplicate({ name: 'Nikhil Bhosale', phone: '+919777000111' }, EXISTING)).toBeUndefined();
  });

  it('ranks matches best first', () => {
    const matches = matchCustomers({ name: 'Suresh Patil', phone: '+919881277654' }, EXISTING);
    expect(matches[0]!.customer.id).toBe(3);
    expect(matches[0]!.score).toBeGreaterThanOrEqual(matches[1]?.score ?? 0);
  });
});

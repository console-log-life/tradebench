import { describe, it, expect } from 'vitest';
import { extractLeadFacts } from '../src/util/leadFacts.js';

describe('what the lead actually provided', () => {
  it('finds a pincode and an address in a complete lead', () => {
    const f = extractLeadFacts(
      'Hi, my name is Zarina Mirza, number 9777000111. Address: Flat 11, Orchid Towers, Aundh, Pune 411007.',
    );
    expect(f.pincode).toBe('411007');
    expect(f.hasServiceAddress).toBe(true);
    expect(f.phone).toBe('9777000111');
  });

  it('does not mistake part of a phone number for a pincode', () => {
    const f = extractLeadFacts('Hello, this is Pradeep Kale, 9765000111. AC is not cooling. Please send someone soon.');
    expect(f.pincode).toBeNull();
    expect(f.hasServiceAddress).toBe(false);
    expect(f.phone).toBe('9765000111');
  });

  it('reads a phone number however it was written', () => {
    expect(extractLeadFacts('call me on +91 98220 11045').phone).toBe('9822011045');
    expect(extractLeadFacts('09822011045 is my number').phone).toBe('9822011045');
    expect(extractLeadFacts('(098) 220-11045').phone).toBe('9822011045');
  });

  it('treats a locality with no pincode as no address', () => {
    const f = extractLeadFacts(
      'Name: Shalini Rao. Phone 9765000123. Address: somewhere in Kothrud, I will send the exact flat number later.',
    );
    expect(f.pincode).toBeNull();
    expect(f.hasServiceAddress).toBe(false);
    expect(f.addressHints).toContain('address');
  });

  it('treats a bare pincode with no street as no address', () => {
    const f = extractLeadFacts('AC not cooling. 411007.');
    expect(f.pincode).toBe('411007');
    expect(f.hasServiceAddress).toBe(false);
  });

  it('survives an empty lead', () => {
    const f = extractLeadFacts('');
    expect(f).toEqual({ pincode: null, hasServiceAddress: false, phone: null, addressHints: [] });
  });
});

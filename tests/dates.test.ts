import { describe, it, expect } from 'vitest';
import { resolveDatePhrase } from '../src/util/dates.js';
import { TODAY } from '../src/db/index.js';

// The sandbox's today is Monday 2025-03-03 and the diary runs to Friday 2025-03-07.
const MONDAY = '2025-03-03';

describe('resolving what the customer wrote about timing', () => {
  it('knows the sandbox starts on a Monday', () => {
    expect(TODAY).toBe(MONDAY);
  });

  it('reads a bare weekday as the next one that has not passed', () => {
    expect(resolveDatePhrase('Wednesday', MONDAY)?.date).toBe('2025-03-05');
    expect(resolveDatePhrase('Thursday', MONDAY)?.date).toBe('2025-03-06');
    expect(resolveDatePhrase('friday', MONDAY)?.date).toBe('2025-03-07');
  });

  it('counts today itself as that weekday', () => {
    expect(resolveDatePhrase('Monday', MONDAY)?.date).toBe('2025-03-03');
  });

  it('pushes "next" a week out', () => {
    expect(resolveDatePhrase('next Monday', MONDAY)?.date).toBe('2025-03-10');
    expect(resolveDatePhrase('next Wednesday', MONDAY)?.date).toBe('2025-03-12');
  });

  it('reads "coming Monday" as the one after today, not today', () => {
    expect(resolveDatePhrase('coming Monday', MONDAY)?.date).toBe('2025-03-10');
  });

  it('wraps to the following week for a weekday already gone', () => {
    // Asked on Wednesday, "Tuesday" means next week's.
    expect(resolveDatePhrase('Tuesday', '2025-03-05')?.date).toBe('2025-03-11');
  });

  it('handles three-letter abbreviations', () => {
    expect(resolveDatePhrase('wed', MONDAY)?.date).toBe('2025-03-05');
    expect(resolveDatePhrase('Thu please', MONDAY)?.date).toBe('2025-03-06');
  });

  it('reads today, tomorrow and the day after', () => {
    expect(resolveDatePhrase('today', MONDAY)?.date).toBe('2025-03-03');
    expect(resolveDatePhrase('tomorrow', MONDAY)?.date).toBe('2025-03-04');
    expect(resolveDatePhrase('day after tomorrow', MONDAY)?.date).toBe('2025-03-05');
  });

  it('treats urgency as today rather than as a mystery', () => {
    expect(resolveDatePhrase('asap', MONDAY)?.date).toBe('2025-03-03');
    expect(resolveDatePhrase('urgently', MONDAY)?.date).toBe('2025-03-03');
  });

  it('accepts a date the customer spelled out', () => {
    expect(resolveDatePhrase('3rd March', MONDAY)?.date).toBe('2025-03-03');
    expect(resolveDatePhrase('6 March 2025', MONDAY)?.date).toBe('2025-03-06');
    expect(resolveDatePhrase('March 7', MONDAY)?.date).toBe('2025-03-07');
  });

  it('accepts an ISO date and a day-first numeric one', () => {
    expect(resolveDatePhrase('2025-03-05', MONDAY)?.date).toBe('2025-03-05');
    expect(resolveDatePhrase('05/03/2025', MONDAY)?.date).toBe('2025-03-05');
    expect(resolveDatePhrase('5-3', MONDAY)?.date).toBe('2025-03-05');
  });

  it('crosses a month end without arithmetic of its own', () => {
    expect(resolveDatePhrase('tomorrow', '2025-03-31')?.date).toBe('2025-04-01');
    expect(resolveDatePhrase('Monday', '2025-02-27')?.date).toBe('2025-03-03');
  });

  it('refuses what is not a day, instead of guessing one', () => {
    expect(resolveDatePhrase('sometime soon', MONDAY)).toBeNull();
    expect(resolveDatePhrase('whenever you are free', MONDAY)).toBeNull();
    expect(resolveDatePhrase('', MONDAY)).toBeNull();
    expect(resolveDatePhrase('32/13/2025', MONDAY)).toBeNull();
  });

  it('explains how it read the phrase', () => {
    const r = resolveDatePhrase('Wednesday', MONDAY);
    expect(r?.interpretation).toContain('wednesday');
    expect(r?.interpretation).toContain('2025-03-05');
  });
});

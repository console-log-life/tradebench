/**
 * Turning what a customer wrote into a date the diary understands.
 *
 * "Wednesday" is not a date, and working it out from a fixed today is exactly
 * the kind of arithmetic a language model gets wrong quietly: it books a real
 * slot on the wrong day and nothing downstream notices. So the office does it
 * once, here, with a function that can be tested.
 */

const WEEKDAYS = [
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
] as const;

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
] as const;

export type ResolvedDate = {
  date: string;
  /** How the phrase was read, so a human reviewing the trace can disagree with it. */
  interpretation: string;
};

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Parse a YYYY-MM-DD as a UTC date, so no local timezone can shift the day. */
function fromIso(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function addDays(iso: string, days: number): string {
  const d = fromIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

function weekdayName(iso: string): string {
  return WEEKDAYS[fromIso(iso).getUTCDay()] as string;
}

/**
 * Resolve a date phrase against a fixed "today".
 *
 * Bare weekday names mean the next such day that has not already passed,
 * counting today itself: asked on a Monday, "Monday" is today, and
 * "next Monday" is a week away. Returns null when the phrase is not a date,
 * which is a legitimate answer: the caller should ask rather than guess.
 */
export function resolveDatePhrase(phrase: string, today: string): ResolvedDate | null {
  const text = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return null;

  if (/^(today|this morning|this afternoon|this evening|right now|now|asap|as soon as possible|urgent(ly)?)$/.test(text)) {
    return { date: today, interpretation: `"${phrase}" read as today, ${today}` };
  }
  if (/^tomorrow$/.test(text)) {
    return { date: addDays(today, 1), interpretation: `"${phrase}" read as the day after ${today}` };
  }
  if (/^(day after tomorrow|the day after tomorrow)$/.test(text)) {
    return { date: addDays(today, 2), interpretation: `"${phrase}" read as two days after ${today}` };
  }
  if (/^yesterday$/.test(text)) {
    return { date: addDays(today, -1), interpretation: `"${phrase}" read as the day before ${today}` };
  }

  // 2025-03-05
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    if (Number.isNaN(fromIso(candidate).getTime())) return null;
    return { date: candidate, interpretation: `"${phrase}" is already a date` };
  }

  // 05/03/2025 and 5-3-2025, read day-first as the customers here write them.
  const numeric = text.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    const yearRaw = numeric[3];
    const year = yearRaw === undefined
      ? Number(today.slice(0, 4))
      : yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { date: candidate, interpretation: `"${phrase}" read day-first as ${candidate}` };
  }

  // 3rd March, March 3, 3 March 2025
  const monthName = MONTHS.find((m) => text.includes(m) || text.includes(m.slice(0, 3)));
  if (monthName) {
    const dayMatch = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/);
    if (dayMatch) {
      const day = Number(dayMatch[1]);
      if (day >= 1 && day <= 31) {
        const yearMatch = text.match(/\b(20\d{2})\b/);
        const year = yearMatch ? Number(yearMatch[1]) : Number(today.slice(0, 4));
        const month = MONTHS.indexOf(monthName) + 1;
        const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { date: candidate, interpretation: `"${phrase}" read as ${candidate}` };
      }
    }
  }

  // Weekday names, with or without "this"/"next"/"coming".
  const weekday = WEEKDAYS.find((w) => new RegExp(`\\b${w}\\b`).test(text) || new RegExp(`\\b${w.slice(0, 3)}\\b`).test(text));
  if (weekday) {
    const wanted = WEEKDAYS.indexOf(weekday);
    const current = fromIso(today).getUTCDay();
    let delta = (wanted - current + 7) % 7;
    const isNext = /\bnext\b/.test(text);
    if (isNext) delta += 7;
    else if (delta === 0 && /\b(coming|following)\b/.test(text)) delta = 7;
    const date = addDays(today, delta);
    const how = delta === 0 ? 'which is today' : `${delta} day(s) after ${today}`;
    return { date, interpretation: `"${phrase}" read as ${weekday} ${date}, ${how}` };
  }

  return null;
}

export { weekdayName, addDays };

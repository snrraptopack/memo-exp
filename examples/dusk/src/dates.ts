/**
 * Days as the journal names them: `2026-12-22`, in the person's own time.
 *
 * A list shows many of them at once, so everything here is worked out with numbers and texts. A `Date` for
 * each row, handed to a method such as `toLocaleDateString`, is watched by Auwla for changes, and hundreds
 * of them made the journal slow to open (`verse/auwla-bugs.md`).
 */

const DAY = 24 * 60 * 60 * 1000;

/** The names of the months and of the days from Sunday, in the person's language. */
interface Names {
  readonly months: readonly string[];
  readonly days: readonly string[];
  readonly shortDays: readonly string[];
}

let names: Names | undefined;

/** Asked for once, when the first is needed: before that the phone has not said which language it is. */
function namesNow(): Names {
  names ??= {
    // Any year whose months and days are easy to count: the 4th of January 2026 is a Sunday.
    months: Array.from({ length: 12 }, (_, month) => new Date(2026, month, 4, 12).toLocaleDateString(undefined, { month: 'long' })),
    days: Array.from({ length: 7 }, (_, day) => new Date(2026, 0, 4 + day, 12).toLocaleDateString(undefined, { weekday: 'long' })),
    shortDays: Array.from({ length: 7 }, (_, day) => new Date(2026, 0, 4 + day, 12).toLocaleDateString(undefined, { weekday: 'short' })),
  };
  return names;
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

function keyOf(year: number, month: number, day: number): string {
  return `${year}-${twoDigits(month)}-${twoDigits(day)}`;
}

export function yearOf(key: string): number {
  return Number(key.slice(0, 4));
}

/** From 1 to 12. */
export function monthOf(key: string): number {
  return Number(key.slice(5, 7));
}

/** The day of the month. */
export function numberOf(key: string): number {
  return Number(key.slice(8, 10));
}

/** The days since the 1st of January 1970, a Thursday. */
function countOf(key: string): number {
  return Date.UTC(yearOf(key), monthOf(key) - 1, numberOf(key)) / DAY;
}

/** The day of the week, 0 being Sunday. */
function weekdayOf(key: string): number {
  return (countOf(key) + 4) % 7;
}

/** Today, by the person's clock. */
export function todayKey(): string {
  const now = new Date();
  return keyOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** How many days a month has. */
export function daysIn(year: number, month: number): number {
  return Date.UTC(year, month, 1) / DAY - Date.UTC(year, month - 1, 1) / DAY;
}

/** The day before `key`. */
export function dayBefore(key: string): string {
  const number = numberOf(key);
  if (number > 1) {
    return `${key.slice(0, 8)}${twoDigits(number - 1)}`;
  }
  const first = monthsBefore(key, 1);
  return keyOf(first.year, first.month, daysIn(first.year, first.month));
}

/** The month this many months before the one `key` is in. */
export function monthsBefore(key: string, count: number): { readonly year: number; readonly month: number } {
  const months = yearOf(key) * 12 + monthOf(key) - 1 - count;
  return { year: Math.floor(months / 12), month: months % 12 + 1 };
}

/** One place in a month's grid. */
export interface Place {
  /** Which place of its week it is, from 0. */
  readonly id: number;
  /** Null before the first of the month and after the last. */
  readonly day: string | null;
}

/** One line of the grid. */
export interface Week {
  readonly id: number;
  readonly places: readonly Place[];
}

/** A month in weeks that start on Monday. */
export function weeksOf(year: number, month: number): Week[] {
  const places: (string | null)[] = [];
  const blank = (weekdayOf(keyOf(year, month, 1)) + 6) % 7;
  for (let place = 0; place < blank; place++) {
    places.push(null);
  }
  for (let day = 1; day <= daysIn(year, month); day++) {
    places.push(keyOf(year, month, day));
  }
  while (places.length % 7 !== 0) {
    places.push(null);
  }

  const weeks: Week[] = [];
  for (let start = 0; start < places.length; start += 7) {
    weeks.push({ id: start / 7, places: places.slice(start, start + 7).map((day, id) => ({ id, day })) });
  }
  return weeks;
}

/** `Tuesday`, or `Tue`. */
export function weekdayName(key: string, length: 'long' | 'short'): string {
  const { days, shortDays } = namesNow();
  return (length === 'long' ? days : shortDays)[weekdayOf(key)]!;
}

/** `December 2026` */
export function monthName(year: number, month: number): string {
  return `${namesNow().months[month - 1]} ${year}`;
}

/** The whole day as the person's language writes it, for the places that show one: `December 22, 2026`. */
export function fullDate(key: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(yearOf(key), monthOf(key) - 1, numberOf(key), 12).toLocaleDateString(undefined, options);
}

/** "Good evening", by the clock. */
export function greeting(hour: number): string {
  if (hour < 5) return 'Still up?';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

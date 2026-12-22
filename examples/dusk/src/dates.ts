/** Days as the journal names them: `2026-12-22`, in the person's own time. */

export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Noon of the day, which no change of the clocks moves into another. */
export function dateOf(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year!, month! - 1, day!, 12);
}

/** The day this many days from `key`; a negative number goes back. */
export function daysFrom(key: string, count: number): string {
  const date = dateOf(key);
  date.setDate(date.getDate() + count);
  return dayKey(date);
}

/** "Good evening", by the clock. */
export function greeting(hour: number): string {
  if (hour < 5) return 'Still up?';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

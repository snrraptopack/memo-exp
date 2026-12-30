import { getPreferences } from '#server-functions';

// Times are formatted in the reader's language and time zone, which the server reads from the
// request, so the server's HTML and the browser's text match (docs: Dates, numbers and languages).

/** Shared by every component: read once per page. */
export const preferences = getPreferences();

const DAY = 24 * 60 * 60 * 1000;

function parts(time: number) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: preferences.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return format.format(new Date(time));
}

/** `14:05`, in the reader's clock style. */
export function clockTime(time: number) {
  return new Date(time).toLocaleTimeString(preferences.language, {
    timeZone: preferences.timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Whole days between two times, by the reader's calendar. */
function daysBetween(earlier: number, later: number) {
  const a = Date.parse(parts(earlier));
  const b = Date.parse(parts(later));
  return Math.round((b - a) / DAY);
}

/** For chat lists: the time today, "Yesterday", a weekday this week, or a date. */
export function listTime(time: number, now: number) {
  const days = daysBetween(time, now);
  if (days <= 0) return clockTime(time);
  if (days === 1) return 'Yesterday';
  if (days < 7) {
    return new Date(time).toLocaleDateString(preferences.language, { timeZone: preferences.timeZone, weekday: 'short' });
  }
  return new Date(time).toLocaleDateString(preferences.language, {
    timeZone: preferences.timeZone,
    day: 'numeric',
    month: 'short',
    ...(days > 300 ? { year: '2-digit' } : {}),
  });
}

/** For the separators between days in a chat. */
export function dayLabel(time: number, now: number) {
  const days = daysBetween(time, now);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(time).toLocaleDateString(preferences.language, {
    timeZone: preferences.timeZone,
    weekday: days < 7 ? 'long' : undefined,
    day: days < 7 ? undefined : 'numeric',
    month: days < 7 ? undefined : 'long',
    year: days > 300 ? 'numeric' : undefined,
  });
}

/** A key that's the same for two times on the same calendar day. */
export function dayKey(time: number) {
  return parts(time);
}

/** "last seen 5 minutes ago", "last seen today at 14:05", … */
export function lastSeenText(time: number, now: number) {
  if (time === 0) return 'offline';
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return 'last seen just now';
  if (minutes < 60) return `last seen ${minutes} min ago`;
  const days = daysBetween(time, now);
  if (days === 0) return `last seen today at ${clockTime(time)}`;
  if (days === 1) return `last seen yesterday at ${clockTime(time)}`;
  return `last seen ${listTime(time, now)}`;
}

export function relativeTime(time: number, now: number) {
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return listTime(time, now);
}

export function duration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}

/** Tells the server the browser's time zone, for the next page it renders. */
export function rememberTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const saved = /(?:^|;\s*)tz=([^;]*)/.exec(document.cookie)?.[1];
  if (zone && saved !== zone) {
    document.cookie = `tz=${zone}; path=/; max-age=31536000; samesite=lax`;
  }
}

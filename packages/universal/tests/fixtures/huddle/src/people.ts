/**
 * Small helpers the screens share: who is posting, how a person looks in the list, and how long
 * ago a message was sent. Plain functions, the same on the web and on a native host.
 */

/** The key in `localStorage` that the name this device posts as is saved under. */
export const NAME_KEY = 'huddle-name';

/** The colors a person's round badge can have, picked by their name so it stays the same. */
const BADGE_COLORS = ['#e8735a', '#f2a65a', '#5aa9e8', '#7bc48f', '#a07be8', '#e85a8f'];

/** The color of `name`'s badge: the same name gets the same color on every screen. */
export function badgeColor(name: string): string {
  let total = 0;
  for (const character of name) {
    total = (total * 31 + character.charCodeAt(0)) % 997;
  }
  return BADGE_COLORS[total % BADGE_COLORS.length]!;
}

/** The letters a person's badge shows: the first letter of their first two words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== '');
  return words.slice(0, 2).map((word) => word[0]!.toUpperCase()).join('') || '?';
}

/**
 * How long ago `sentAt` was, as a short label: "now", "5m", "3h", or the date for older ones.
 * Written out by hand, since a native page has no `Intl` to format dates with.
 */
export function timeLabel(sentAt: number, now = Date.now()): string {
  const minutes = Math.floor((now - sentAt) / 60_000);
  if (minutes < 1) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }

  const date = new Date(sentAt);
  return `${date.getDate()}/${date.getMonth() + 1}`;
}

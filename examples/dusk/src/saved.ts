/**
 * What Dusk keeps on the device, in `localStorage`: the web's own, which is a file of the app's on
 * the desktop and a phone.
 *
 * In a browser it was once kept under `auwla:` and the key. It is found there until it is next saved,
 * which also takes the old copy away: a journal someone erases must not stay behind.
 */
const olderKey = (key: string) => `auwla:${key}`;

/** What was saved under `key`, or `otherwise` the first time. */
export function read<T>(key: string, otherwise: T): T {
  const saved = localStorage.getItem(key) ?? localStorage.getItem(olderKey(key));
  return saved === null ? otherwise : JSON.parse(saved);
}

export function save(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
  localStorage.removeItem(olderKey(key));
}

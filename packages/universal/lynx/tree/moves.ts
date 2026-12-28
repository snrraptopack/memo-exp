/**
 * Whether elements may stand elsewhere on the screen than before: after each change that is shown, and as something scrolls
 * or the window gets another size. `IntersectionObserver` lives by it, and a long list whose rows are not all made yet
 * (`layout/far-rows.ts`). Nobody listens in an app that has neither.
 */
const heard = new Set<() => void>();

/** Have `call` told each time. */
export function onMoves(call: () => void): void {
  heard.add(call);
}

/** Tell `call` no more. */
export function offMoves(call: () => void): void {
  heard.delete(call);
}

export function mayHaveMoved(): void {
  heard.forEach((call) => call());
}

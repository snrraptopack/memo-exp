/**
 * Whether elements may stand elsewhere on the screen than before: after each change that is shown, and as something scrolls
 * or the window gets another size. `IntersectionObserver` lives by it. Nobody listens in an app that has none.
 */
let heard: (() => void) | undefined;

/** Have `call` told each time, or nobody. */
export function onMoves(call: (() => void) | undefined): void {
  heard = call;
}

export function mayHaveMoved(): void {
  heard?.();
}

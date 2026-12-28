/**
 * A counter every compiled write advances: a write batch mark, a published
 * version and an observed edit. Work that can only change after a write, such
 * as refreshing a shared owner's derivations (`shared-writes.ts`), runs once
 * per epoch instead of on every read.
 */
let epoch = 0;
let watcher: (() => void) | null = null;

export function advanceWriteEpoch(): void {
  epoch++;
  if (watcher !== null) watcher();
}

/** The server entry's (`server.ts`): a page written as text hears of its own writes (`text-view.ts`). */
export function watchWrites(watch: () => void): void {
  watcher = watch;
}

export function writeEpoch(): number {
  return epoch;
}

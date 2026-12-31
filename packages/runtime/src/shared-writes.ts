/** Shared version notifications retain native module/factory values. */
import { forgetReads, publishVersion, publishVersions, trackRead } from './computation';
import { recoveryHooks } from './recovery-hooks';
import { unchangedWrite } from './write-batch';
import { writeEpoch } from './write-epoch';

export interface WatchedSharedRoot {
  readonly read: () => unknown;
  readonly notify: () => void;
}

export interface SharedWrites {
  stale(): boolean;
  refreshing(): void;
  mark(written?: object): void;
  check(): void;
  /** Register an additional cell key created after this batch (`createSharedCell`). */
  addKey(key: object): void;
  /** The keys that say who reads this state, or null where values are derived from it (`mutation-roots.ts`, `followed`). */
  followers(): readonly object[] | null;
  /**
   * The call that made this state is over, and gives `value`. What ran the call does not depend on the state for having
   * read it meanwhile: run again, it would make another. An effect that makes a map, and has a callback that asks the map
   * for its zoom, made a new map at each zoom (2026-12-30). What is read of the state from here on counts as ever.
   */
  settled<T>(value: T): T;
  /** Internal hook called by `watchSharedRoots` (`mutation.ts`) so `shared-writes.ts` never imports `mutation.ts`. */
  attachWatched(roots: readonly WatchedSharedRoot[], checker: (watched: readonly WatchedSharedRoot[]) => void): readonly WatchedSharedRoot[];
}

export type SharedCell<T = unknown> = readonly [
  read: () => T,
  mutate: <V>(value?: V) => V,
  assign: <V>(before: unknown, after: V) => V,
  key: object,
  version: () => number,
];

/**
 * `keys` are the owner's bindings. A write notifies the readers of the binding
 * written and of every `recomputed` binding (a derived value refreshes when it
 * is read, so its readers cannot be told which input changed). Readers of
 * other state are not woken: a list row reading `selected` is untouched by a
 * write to `data`.
 */
export function createSharedWrites(keys: readonly object[] = [], recomputed: readonly object[] = keys): SharedWrites {
  const allKeys: object[] = [...keys];
  const watched: WatchedSharedRoot[] = [];
  let checkWatched: ((roots: readonly WatchedSharedRoot[]) => void) | null = null;
  let refreshed = -1;
  return {
    /**
     * Whether a write happened since the owner's last refresh began. Only a
     * write can make its derivations or watched roots differ, so the readers
     * of one render refresh once, not once per read. A refresh that writes
     * leaves the owner stale, and the next read refreshes again.
     */
    stale(): boolean {
      // An effect that called a library may read a value derived from what it handed over.
      recoveryHooks.checkCrossed();
      return refreshed !== writeEpoch();
    },
    refreshing(): void {
      refreshed = writeEpoch();
    },
    mark(written?: object) {
      if (watched.length > 0 && checkWatched !== null) checkWatched(watched);
      if (written !== undefined && recomputed.length === 0) {
        publishVersion(written, written);
        return;
      }
      publishVersions(written === undefined ? allKeys : [written, ...recomputed], written);
    },
    /** Lazy derivations can replace their value after the input write published. */
    check() {
      if (checkWatched !== null) checkWatched(watched);
    },
    addKey(key: object) {
      allKeys.push(key);
    },
    followers() {
      return recomputed.length > 0 ? null : allKeys;
    },
    settled(value) {
      forgetReads(allKeys);
      return value;
    },
    attachWatched(roots, checker) {
      watched.push(...roots);
      checkWatched = checker;
      return watched;
    },
  };
}

/**
 * Compact reactive cell for a plain shared binding (`shared-dom.ts`): owns its
 * version counter, identity key, tracked reader, mutation notifier, and
 * unchanged-write assigner in one call instead of 15 lines of emitted boilerplate.
 */
export function createSharedCell<T>(get: () => T, batch: SharedWrites): SharedCell<T> {
  let version = 0;
  const key = {};
  batch.addKey(key);
  const current = () => version;
  const mutate = <V>(value?: V): V => {
    version++;
    batch.mark(key);
    return value as V;
  };
  return [
    () => trackRead(current, get(), key),
    mutate,
    <V>(before: unknown, after: V): V => (unchangedWrite(before, after) ? after : mutate(after)),
    key,
    current,
  ];
}

/** Shared version notifications retain native module/factory values. */
import { publishVersion, publishVersions } from './computation';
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
  /** Internal hook called by `watchSharedRoots` (`mutation.ts`) so `shared-writes.ts` never imports `mutation.ts`. */
  attachWatched(roots: readonly WatchedSharedRoot[], checker: (watched: readonly WatchedSharedRoot[]) => void): readonly WatchedSharedRoot[];
}

/**
 * `keys` are the owner's bindings. A write notifies the readers of the binding
 * written and of every `recomputed` binding (a derived value refreshes when it
 * is read, so its readers cannot be told which input changed). Readers of
 * other state are not woken: a list row reading `selected` is untouched by a
 * write to `data`.
 */
export function createSharedWrites(keys: readonly object[], recomputed: readonly object[] = keys): SharedWrites {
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
      publishVersions(written === undefined ? keys : [written, ...recomputed], written);
    },
    /** Lazy derivations can replace their value after the input write published. */
    check() {
      if (checkWatched !== null) checkWatched(watched);
    },
    attachWatched(roots, checker) {
      watched.push(...roots);
      checkWatched = checker;
      return watched;
    },
  };
}

/**
 * cleanup.ts - explicit component-owned teardown.
 *
 * The compiler lowers source `$cleanup(disposer)` calls to
 * `cleanup(componentId, disposer)`. Registrations may happen before the
 * component enters the entity registry; unregistering the entity owns and
 * synchronously drains its disposers.
 *
 * Disposer storage lives on the active application runtime, so concurrent
 * server requests never drain each other's teardowns.
 */

import { getExtensionStore, onEntityDispose, peekExtensionStore, type EntityId } from './kernel';

export type CleanupDisposer = () => void;

// Only the compiler's arrow can run without a receiver. A second registration
// promotes it to the ordinary list. Null marks an owner being drained.
type Registration = CleanupDisposer | CleanupDisposer[] | null;
interface CleanupStore {
  readonly cleanups: Map<EntityId, Registration>;
}

function store(): CleanupStore {
  return getExtensionStore('cleanup', () => ({
    cleanups: new Map<EntityId, Registration>(),
  }));
}

let disposalInstalled = false;

function ensureDisposalInstalled(): void {
  if (disposalInstalled) return;
  disposalInstalled = true;
  onEntityDispose(disposeOwnerCleanups);
}

/** Register one disposer for an entity and return it unchanged. */
export function cleanup(
  owner: EntityId,
  disposer: CleanupDisposer,
): CleanupDisposer {
  registerCleanup(owner, disposer, false);
  return disposer;
}

/** @internal The single arrow emitted for the component's DOM sites. */
export function cleanupSites(owner: EntityId, disposer: CleanupDisposer): void {
  registerCleanup(owner, disposer, true);
}

function registerCleanup(owner: EntityId, disposer: CleanupDisposer, sites: boolean): void {
  if (typeof disposer !== 'function') {
    throw new TypeError('[auwla] cleanup(disposer) requires a function');
  }
  const { cleanups } = store();
  const registered = cleanups.get(owner);
  if (registered === null) {
    throw new Error(
      `[auwla] cannot register cleanup while '${owner}' is being unregistered`,
    );
  }
  ensureDisposalInstalled();
  if (registered === undefined) {
    cleanups.set(owner, sites ? disposer : [disposer]);
  } else if (typeof registered === 'function') {
    cleanups.set(owner, [registered, disposer]);
  } else {
    registered.push(disposer);
  }
}

/** Attach a resource now; early disposal also removes its owner's registration. */
export function ownCleanup(owner: EntityId, disposer: CleanupDisposer): CleanupDisposer {
  let active = true;
  const release = (): void => {
    if (!active) return;
    active = false;
    const registered = store().cleanups.get(owner);
    if (Array.isArray(registered)) {
      const index = registered.indexOf(release);
      if (index >= 0) registered.splice(index, 1);
    }
    disposer();
  };
  cleanup(owner, release);
  return release;
}

/** @internal Whether `owner` currently has any registered cleanup disposers. */
export function hasOwnerCleanups(owner: EntityId): boolean {
  const cleanups = peekExtensionStore<CleanupStore>('cleanup')?.cleanups;
  return cleanups !== undefined && cleanups.has(owner);
}

/** @internal The owners that still have disposers, the last to register first. */
export function cleanupOwners(): EntityId[] {
  return [...peekExtensionStore<CleanupStore>('cleanup')?.cleanups.keys() ?? []].reverse();
}

/**
 * Drain an owner's disposers in reverse registration order.
 * Teardown continues after individual failures; the kernel reports them once
 * the complete subtree has been removed.
 */
export function disposeOwnerCleanups(owner: EntityId): unknown[] | void {
  const cleanups = peekExtensionStore<CleanupStore>('cleanup')?.cleanups;
  if (cleanups === undefined || cleanups.size === 0) return;
  const disposers = cleanups.get(owner);
  if (disposers === undefined || disposers === null) return;

  cleanups.set(owner, null);
  const single = typeof disposers === 'function';
  let errors: unknown[] | undefined;
  try {
    for (let i = single ? 0 : disposers.length - 1; i >= 0; i--) {
      try {
        if (single) disposers();
        else disposers[i]!();
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  } finally {
    cleanups.delete(owner);
  }
  return errors;
}

/**
 * Component and shared mutation roots registry.
 *
 * Kept separate from `mutation.ts` so components that only reassign state (without
 * in-place object/array mutation barriers or foreign-code observation) do not pull in
 * the full mutation-barrier and foreign-observation engine.
 */
import {
  getExtensionStore,
  onEntityDispose,
  peekExtensionStore,
  type Entity,
} from './kernel';
import { untracked } from './computation';

/**
 * Where a walk found an object: the container and the key it is stored under. `ENTRY` marks a
 * Map's or Set's entry, which a key cannot name; `null`, a key the edit did not say.
 */
export const ENTRY: unique symbol = Symbol('aw:entry');
export type LinkKey = PropertyKey | typeof ENTRY | null;

export interface Root {
  readonly read: () => unknown;
  readonly notify: () => void;
  /** The notifier compiled edits through this binding call; such an edit has already notified it. */
  readonly direct?: () => void;
}

/**
 * A root's current value, for the index: which root holds an edited object. The index is the
 * runtime's bookkeeping, not a read by the code that edits, so whatever computation is running
 * records nothing. Otherwise an effect that pushes to one array came to depend on every root the
 * walk read, such as a page's loading data source, and ran again when that data arrived.
 */
export function readRoot(root: Root): unknown {
  return untracked(root.read);
}

export const sharedRoots = new Set<WeakRef<object>>();
export const rootsOfShared = new WeakMap<object, readonly Root[]>();

export function registerSharedMutationRoots(owner: object, bindings: readonly Root[]): void {
  if (!rootsOfShared.has(owner)) sharedRoots.add(new WeakRef(owner));
  rootsOfShared.set(owner, bindings);
}

/**
 * A component root, through which the index refers to it. Disposal clears
 * `root`, so an object that outlives the component does not retain its closure.
 */
export interface Slot {
  root: Root | null;
  readonly store: RootStore;
  /** Reverse memberships let disposal and reindexing remove old records exactly. */
  buckets: Set<Slot>[] | null;
}

/**
 * Component roots, indexed by the objects they reach, so a store notifies the
 * roots that hold the edited object without visiting every mounted component.
 * A component can mount one root per instance (10k rows: 10k roots).
 */
export interface RootStore {
  readonly entities: Map<string, readonly Slot[]>;
  readonly holders: WeakMap<object, Set<Slot>>;
  /** Roots to walk before the next lookup: new, moved, or after an unknown edit. */
  readonly unwalked: Set<Slot>;
}

export interface Reach {
  value: unknown;
  readonly objects: WeakSet<object>;
  /** Where each object was last found under this root; `null` for a value the root held. */
  readonly links: WeakMap<object, { readonly container: object; readonly key: LinkKey } | null>;
  stale: boolean;
  /** Accessors and sparse arrays can supply values absent from data descriptors. */
  untracked: boolean;
  /** Extensions since this root was last walked from scratch. */
  extensions: number;
}

export const reaches = new WeakMap<Root, Reach>();

let rootDisposalInstalled = false;

export function roots(): RootStore {
  if (!rootDisposalInstalled) {
    rootDisposalInstalled = true;
    onEntityDispose((id) => {
      const store = peekExtensionStore<RootStore>('aw:mutation-roots');
      if (store !== undefined) release(store, id);
    });
  }
  return getExtensionStore('aw:mutation-roots', () => ({
    entities: new Map(), holders: new WeakMap(), unwalked: new Set(),
  }));
}

export function release(store: RootStore, id: string): void {
  const slots = store.entities.get(id);
  if (slots === undefined) return;
  for (const slot of slots) {
    if (slot.root !== null) {
      reaches.delete(slot.root);
    }
    slot.root = null;
    detach(slot);
    store.unwalked.delete(slot);
  }
  store.entities.delete(id);
}

export function detach(slot: Slot): void {
  if (slot.buckets === null) {
    return;
  }
  for (const bucket of slot.buckets) {
    bucket.delete(slot);
  }
  slot.buckets = null;
}

export function watchMutationRoots(entity: Entity, bindings: readonly Root[]): void {
  const store = roots();
  release(store, entity.id);
  const slots = bindings.map((root): Slot => ({ root, store, buckets: null }));
  store.entities.set(entity.id, slots);
  for (const slot of slots) store.unwalked.add(slot);
}

/** Release a completed update's old graph; rebuild lazily before the next lookup. */
export function checkMutationRoots(entity: Entity): void {
  const store = peekExtensionStore<RootStore>('aw:mutation-roots');
  if (store === undefined) return;
  for (const slot of store.entities.get(entity.id) ?? []) {
    if (slot.root === null) {
      continue;
    }
    const root = slot.root;
    const known = reaches.get(root);
    if (known === undefined) {
      // Opaque edits forget the reach before notifying this component.
      // Its completed update can release the old buckets without rebuilding.
      if (store.unwalked.has(slot)) {
        detach(slot);
      }
      continue;
    }
    const changed = known.stale || !Object.is(known.value, readRoot(root));
    if (slot.root !== root) {
      continue;
    }
    // A set extended within the turn (`walk`) may hold objects the root dropped; it is
    // released here like any other, so no bucket outlives the update that dropped it.
    if (changed) {
      // Reverse memberships must not retain buckets for historical graphs.
      // The next lookup already knows how to rebuild an unwalked root.
      reaches.delete(root);
      detach(slot);
      store.unwalked.add(slot);
    }
  }
}

/** Shared readers return native bindings; checking identity does not walk their data. */
export function checkSharedMutationRoots(bindings: readonly Root[]): void {
  for (const root of bindings) {
    const known = reaches.get(root);
    if (known !== undefined && !Object.is(known.value, readRoot(root))) {
      // A reassignment can be the final action in a turn, such as clearing a
      // list. Do not retain its previous graph until some later mutation.
      reaches.delete(root);
    }
  }
}

/** Attach mutable shared roots to a `createSharedWrites` owner without coupling `shared-writes.ts` to `mutation.ts`. */
export function watchSharedRoots(
  owner: { attachWatched(roots: readonly Root[], checker: (watched: readonly Root[]) => void): readonly Root[] },
  bindings: readonly Root[],
): void {
  const watched = owner.attachWatched(bindings, checkSharedMutationRoots);
  registerSharedMutationRoots(owner, watched);
}

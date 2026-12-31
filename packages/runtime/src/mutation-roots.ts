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
  type ApplicationRuntime,
  type Entity,
} from './kernel';
import { followedKeys, unreported, untracked } from './computation';
import { askFields, fieldsAsked, noteReader, type Fields } from './mutation-clock';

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
  /** The fields that are read of its value, where the compiler knows them all (`compiler/src/optimize/read-fields.ts`). */
  readonly fields?: Fields;
  /** Of a component's value that only its callbacks read: the key they read it by. Nobody goes by the value until a computation does. */
  readonly key?: object;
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

/** A root, as the index refers to it. */
export interface Slot {
  /** `null` once the component or the shared state it belongs to is gone. */
  readonly root: Root | null;
  readonly store: RootIndex;
  /** Reverse memberships let disposal and reindexing remove old records exactly. */
  buckets: Set<Slot>[] | null;
}

/**
 * Roots, indexed by the objects they reach, so a store notifies the roots that
 * hold the edited object without visiting every root there is. A component can
 * mount one root per instance (10k rows: 10k roots), and so can a function each
 * row calls, for the `let`s its callbacks share.
 *
 * The index is complete for every root walked since its value last changed.
 * It may hold extras (objects a root no longer reaches), which the reach check
 * rejects.
 */
export interface RootIndex {
  readonly holders: WeakMap<object, Set<Slot>>;
  /** Roots to walk before the next lookup: new, moved, or after an unknown edit. */
  readonly unwalked: Set<Slot>;
}

/**
 * A root of module or factory state. The index can outlive that state: an object it
 * reached may be kept by something else. So a slot holds its root weakly, by its place
 * in the state's list, which nothing but the state keeps.
 */
class SharedSlot implements Slot {
  readonly store = sharedIndex;
  buckets: Set<Slot>[] | null = null;
  constructor(private readonly state: SharedState, private readonly place: number) {}
  get root(): Root | null {
    return this.state.list.deref()?.[this.place] ?? null;
  }
}

/** The slots of one shared state's roots, in the order of its list. */
interface SharedState {
  readonly list: WeakRef<readonly Root[]>;
  readonly slots: SharedSlot[];
  /**
   * Whether anything reads the state again after a change: a view, an effect, or a value derived from it. A function that
   * makes a scene and starts its loop has state too, for its callbacks, and nobody else ever reads that. Its roots are
   * not indexed, and what a library made is not compared for them (`library-objects.ts`, `unseen`).
   */
  followed: boolean;
}

/** What makes a list of roots, where it says who reads them (`shared-writes.ts`). */
interface RootOwner {
  /** The keys that its state is read by, or null where values are derived from it, which are asked for only later. */
  followers?(): readonly object[] | null;
}

/** What nobody has followed yet, by the keys it is read by: a whole shared state, or the root of one value (`Root.key`). */
const unfollowed = new WeakMap<object, SharedState | Slot>();

/** A computation settled that read `key`. */
function follow(key: object): void {
  const state = unfollowed.get(key);
  if (state === undefined) return;
  unfollowed.delete(key);
  if (!('slots' in state)) {
    // Not `index`: the computation is about to subscribe to the key, and has not yet.
    addToIndex(state);
    return;
  }
  if (state.followed) return;
  state.followed = true;
  state.slots.forEach(index);
}

/**
 * Index a new root. One that is read through a key waits until something reads it (`follow`): an edit of it has nobody to
 * tell, and walking it would count as showing it.
 */
function index(slot: Slot): void {
  const key = slot.root?.key;
  if (noteReader !== null && key !== undefined && !followedKeys.has(key)) unfollowed.set(key, slot);
  else addToIndex(slot);
}

/** Have `slot` walked before the next lookup: the page goes by what its root gives. */
function addToIndex(slot: Slot): void {
  const { root } = slot;
  if (root === null) return;
  slot.store.unwalked.add(slot);
  noteRoot(root);
}

/** The page goes by what `root` gives (`mutation-clock.ts`, `noteReader`), unless nothing has read it yet. */
function noteRoot(root: Root): void {
  if (noteReader !== null && (root.key === undefined || !unfollowed.has(root.key))) noteReader(readRoot(root));
}

/**
 * A library made something that is compared only where someone goes by it: say what is gone by already. A root that is
 * mounted by now counts as read, even one with a key: until now, nothing noted who read it.
 */
export function noteMountedRoots(runtimes: readonly ApplicationRuntime[]): void {
  followedKeys.follow = follow;
  for (const runtime of runtimes) {
    const components = runtime.state.extensions.get('aw:mutation-roots') as RootStore | undefined;
    for (const slots of components?.entities.values() ?? []) {
      for (const { root } of slots) if (root !== null) noteRoot(root);
    }
  }
  for (const state of sharedStates) state.list.deref()?.forEach(noteRoot);
}

/** Module and factory roots. One index per process: every application runtime reads them. */
export const sharedIndex: RootIndex = { holders: new WeakMap(), unwalked: new Set() };
const sharedStates = new Set<SharedState>();
/** Each owner's list of roots, which grows as its bindings are declared. */
const listOfOwner = new WeakMap<object, readonly Root[]>();
const stateOfList = new WeakMap<readonly Root[], SharedState>();
/** Drops the state of a list that is gone. Made with the first one: a program without shared state sets up nothing. */
let forgetShared: FinalizationRegistry<SharedState> | undefined;

function dropShared(state: SharedState): void {
  sharedStates.delete(state);
  for (const slot of state.slots) {
    detach(slot);
    sharedIndex.unwalked.delete(slot);
  }
}

export function registerSharedMutationRoots(owner: object, bindings: readonly Root[]): void {
  const previous = listOfOwner.get(owner);
  if (previous !== undefined && previous !== bindings) {
    dropShared(stateOfList.get(previous)!);
    stateOfList.delete(previous);
  }
  listOfOwner.set(owner, bindings);
  let state = stateOfList.get(bindings);
  if (state === undefined) {
    state = { list: new WeakRef(bindings), slots: [], followed: true };
    stateOfList.set(bindings, state);
    sharedStates.add(state);
    (forgetShared ??= new FinalizationRegistry(dropShared)).register(bindings, state);
    const keys = noteReader === null ? null : (owner as RootOwner).followers?.();
    if (keys != null && !keys.some(followedKeys.has)) {
      state.followed = false;
      for (const key of keys) unfollowed.set(key, state);
    }
  }
  while (state.slots.length < bindings.length) {
    const slot = new SharedSlot(state, state.slots.length);
    state.slots.push(slot);
    if (state.followed) index(slot);
  }
}

/** A component's root. Disposal clears `root`, so an object that outlives the component does not retain its closure. */
interface ComponentSlot extends Slot {
  root: Root | null;
}

/**
 * The roots of an application's components. A root whose binding was reassigned
 * has already marked its own component, so it is re-checked when that component
 * updates (`checkMutationRoots`), not on every store.
 */
export interface RootStore extends RootIndex {
  readonly entities: Map<string, readonly ComponentSlot[]>;
}

/** What a root reached when it was last walked (`mutation.ts`, `walk`). */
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
  /** The objects of which only these fields were followed (`Root.fields`). Undefined where all of them are followed whole. */
  partly?: Map<object, Fields> | undefined;
}

export const reaches = new WeakMap<Root, Reach>();

let rootDisposalInstalled = false;

function roots(): RootStore {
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

function release(store: RootStore, id: string): void {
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
  slots.forEach(index);
  if (!fieldsAsked && bindings.some((root) => root.fields !== undefined)) askFields();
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
    noteRoot(root);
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
  const state = stateOfList.get(bindings);
  if (state === undefined || !state.followed) return;
  const { slots } = state;
  for (let place = 0; place < slots.length; place++) {
    const root = bindings[place]!;
    noteRoot(root);
    const known = reaches.get(root);
    if (known !== undefined && !Object.is(known.value, readRoot(root))) {
      // A reassignment can be the final action in a turn, such as clearing a
      // list. Do not retain its previous graph until some later mutation.
      reaches.delete(root);
      detach(slots[place]!);
      sharedIndex.unwalked.add(slots[place]!);
    }
  }
}

/**
 * Every write of shared state is followed by `checkSharedMutationRoots`, so the index knows
 * which roots moved. The exception is a write made while the state is being built, which reports
 * nothing (`noteOwnOutput`): the first edit after one checks them all.
 */
export function checkUnreportedWrites(): void {
  if (!unreported.writes) return;
  unreported.writes = false;
  for (const state of sharedStates) {
    const list = state.list.deref();
    if (list !== undefined) checkSharedMutationRoots(list);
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

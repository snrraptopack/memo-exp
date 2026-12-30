/** Native member targets and observation for opaque calls. */
import {
  getActiveApplicationRuntime,
  getExtensionStore,
  known as active,
  onEntityDispose,
  onRuntimeCreated,
  onRuntimeDisposed,
  peekExtensionStore,
  runInApplicationRuntime,
  type ApplicationRuntime,
  type Entity,
} from './kernel';
import { advanceWriteEpoch } from './write-epoch';
import { recoveryHooks } from './recovery-hooks';
import { isRefNode } from './refs';
import { isHandle } from './handles';
import { isBuilding, isEffectInvocation } from './build-scope';
import { tracking, unreported, untracked } from './computation';

const arrayIsArray = Array.isArray;
const objectProto = Object.prototype;
const arrayProto = Array.prototype;

interface Root {
  readonly read: () => unknown;
  readonly notify: () => void;
  /** The notifier compiled edits through this binding call; such an edit has already notified it. */
  readonly direct?: () => void;
  /** The fields that are read of its value, where the compiler knows them all (`compiler/src/optimize/read-fields.ts`). */
  readonly fields?: Fields;
}

/**
 * The fields that are read of an object, each with those that are read of what it holds, or 1 for all of that. A message
 * in a chat reads the chat's members and its kind: another message in it is no change to that one.
 */
export interface Fields {
  readonly [name: string]: Fields | 1;
}

/**
 * What `value` holds in these fields, or null where they do not tell what a read of them sees: a getter reads others, and
 * a class may have one. Such an object counts as a whole.
 */
function ownFields(value: object, fields: Fields): readonly [name: string, held: unknown][] | null {
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== objectProto && prototype !== null) return null;
  const held: [string, unknown][] = [];
  for (const name in fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (descriptor === undefined) continue;
    if (!('value' in descriptor)) return null;
    held.push([name, descriptor.value]);
  }
  return held;
}

/**
 * Whether two objects of props hold the same in the fields a component reads of them. Such an object is a new one each
 * time a parent runs, and so may be a function in it that only the component's handlers call. Edits inside what a field
 * holds are found by `mutatedSince`.
 */
export function sameFields(previous: unknown, next: unknown, fields: Fields): boolean {
  if (Object.is(previous, next)) return true;
  if (!isObject(previous) || !isObject(next)) return false;
  try {
    const had = ownFields(previous, fields);
    const has = had === null ? null : ownFields(next, fields);
    return has !== null && has.length === had!.length
      && has.every(([name, held], index) => name === had![index]![0] && Object.is(held, had![index]![1]));
  } catch {
    // A proxy that does not answer.
    return false;
  }
}

/**
 * A root's current value, for the index: which root holds an edited object. The index is the
 * runtime's bookkeeping, not a read by the code that edits, so whatever computation is running
 * records nothing. Otherwise an effect that pushes to one array came to depend on every root the
 * walk read, such as a page's loading data source, and ran again when that data arrived.
 */
function readRoot(root: Root): unknown {
  return untracked(root.read);
}

/** A root, as the index refers to it. */
interface Slot {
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
interface RootIndex {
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
}

/** Module and factory roots. One index per process: every application runtime reads them. */
const sharedIndex: RootIndex = { holders: new WeakMap(), unwalked: new Set() };
const sharedStates = new Set<SharedState>();
/** Each owner's list of roots, which grows as its bindings are declared. */
const listOfOwner = new WeakMap<object, readonly Root[]>();
const stateOfList = new WeakMap<readonly Root[], SharedState>();
const forgetShared = new FinalizationRegistry<SharedState>(dropShared);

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
    state = { list: new WeakRef(bindings), slots: [] };
    stateOfList.set(bindings, state);
    sharedStates.add(state);
    forgetShared.register(bindings, state);
  }
  while (state.slots.length < bindings.length) {
    const slot = new SharedSlot(state, state.slots.length);
    state.slots.push(slot);
    sharedIndex.unwalked.add(slot);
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
interface RootStore extends RootIndex {
  readonly entities: Map<string, readonly ComponentSlot[]>;
}
function roots(): RootStore {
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
onEntityDispose((id) => {
  const store = peekExtensionStore<RootStore>('aw:mutation-roots');
  if (store !== undefined) release(store, id);
});

export function watchMutationRoots(entity: Entity, bindings: readonly Root[]): void {
  const store = roots();
  release(store, entity.id);
  const slots = bindings.map((root): Slot => ({ root, store, buckets: null }));
  store.entities.set(entity.id, slots);
  for (const slot of slots) store.unwalked.add(slot);
  fieldsAsked ||= bindings.some((root) => root.fields !== undefined);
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

function detach(slot: Slot): void {
  if (slot.buckets === null) {
    return;
  }
  for (const bucket of slot.buckets) {
    bucket.delete(slot);
  }
  slot.buckets = null;
}

function hold(slot: Slot, object: object): void {
  // Reflection can run authored proxy traps that dispose the owner mid-walk.
  if (slot.root === null) {
    return;
  }
  let held = slot.store.holders.get(object);
  if (held === undefined) {
    held = new Set();
    slot.store.holders.set(object, held);
  }
  if (!held.has(slot)) {
    held.add(slot);
    (slot.buckets ??= []).push(held);
  }
}

/**
 * Walk identities through data fields, without invoking an unused accessor.
 *
 * A proxy's traps can throw, and a revoked proxy always does, on a question only this code is
 * asking. The authored code never asked it, so it must not fail: such an object shows no data
 * to watch, here and in `editedBelow` and `snapshot`. It stays a leaf for one object at a time.
 */
/**
 * Where a walk found an object: the container and the key it is stored under. `ENTRY` marks a
 * Map's or Set's entry, which a key cannot name; `null`, a key the edit did not say.
 */
const ENTRY: unique symbol = Symbol('aw:entry');
type LinkKey = PropertyKey | typeof ENTRY | null;

/** Called once per object found. Returning false skips what the object holds. */
type Visit = (object: object, container: object | undefined, key: LinkKey) => boolean | void;

function reachable(
  value: unknown,
  visit: Visit,
  seen = new Set<object>(),
  onUntrackedRead?: () => void,
  container?: object,
  key: LinkKey = null,
): void {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function') || seen.has(value)) return;
  try {
    // DOM work through a mounted ref never changes that ref's binding. Its
    // implementation fields (including a DOM shim's symbols) are not state. Nor are any DOM
    // object's or the framework's own handles' (`handles.ts`).
    if (isRefNode(value) || isHandle(value)) return;
    seen.add(value);
    if (visit(value, container, key) === false) return;
    if (value instanceof Map) Map.prototype.forEach.call(value, (item: unknown, entry: unknown) => {
      reachable(entry, visit, seen, onUntrackedRead, value, ENTRY);
      reachable(item, visit, seen, onUntrackedRead, value, ENTRY);
    });
    if (value instanceof Set) {
      Set.prototype.forEach.call(value, (item: unknown) => reachable(item, visit, seen, onUntrackedRead, value, ENTRY));
    }
    const array = onUntrackedRead !== undefined && arrayIsArray(value);
    let length: unknown;
    let elements = 0;
    for (const field of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)!;
      if (array) {
        if (field === 'length' && 'value' in descriptor) {
          length = descriptor.value;
        } else if (arrayIndex(field)) {
          elements++;
        }
      }
      if ('value' in descriptor) {
        const held: unknown = descriptor.value;
        // Most fields are texts and numbers, and reach nothing.
        if (held !== null && (typeof held === 'object' || typeof held === 'function')) {
          reachable(held, visit, seen, onUntrackedRead, value, field);
        }
      } else {
        onUntrackedRead?.();
      }
    }
    // A native array method can materialize an inherited value from a hole.
    // Descriptor traversal deliberately does not read that inherited element.
    if (array && elements !== length) {
      onUntrackedRead!();
    }
  } catch {
    // Unreadable for now: a leaf, and `walk` tries again at the next edit.
    interrupted = true;
  }
}

/** A walk met an object it could not read, so what it found may be partial. */
let interrupted = false;

function arrayIndex(key: PropertyKey): boolean {
  if (typeof key !== 'string') {
    return false;
  }
  const index = +key;
  return index >= 0 && index < 0xffff_ffff && index % 1 === 0 && `${index}` === key;
}

/**
 * The objects a root reached when it was last walked. Compiled edits keep the
 * set up to date: a store adds what it wrote. An edit that may drop an object
 * marks the set `stale`, since it may now hold extra objects. So a miss is
 * always exact, and a hit on a stale set is checked: up the links to the root's
 * value first (`heldThroughLinks`), by walking again when a link no longer holds.
 * Walking every root on every write would cost the size of all mounted data.
 *
 * A root whose value changed is extended from its new value, not walked again
 * (`wiki3/plan.md`, step 2b): a render that derives a new list from the same items
 * visits the new list's slots, not every item again. The set is then stale. After
 * `EXTENSIONS_BEFORE_REBUILD` extensions the next one walks from scratch, so links
 * and memberships of objects the root no longer reaches do not pile up.
 */
interface Reach {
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
const reaches = new WeakMap<Root, Reach>();
const EXTENSIONS_BEFORE_REBUILD = 16;

/** Shared readers return native bindings; checking identity does not walk their data. */
export function checkSharedMutationRoots(bindings: readonly Root[]): void {
  const slots = stateOfList.get(bindings)?.slots;
  if (slots === undefined) return;
  for (let place = 0; place < slots.length; place++) {
    const root = bindings[place]!;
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
function checkUnreportedWrites(): void {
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
  roots: readonly Root[],
): void {
  const watched = owner.attachWatched(roots, checkSharedMutationRoots);
  registerSharedMutationRoots(owner, watched);
}

/** Whether a root's set can be extended to its new value instead of walked from scratch. */
function extendable(reach: Reach | undefined): reach is Reach {
  return reach !== undefined && !reach.untracked && reach.extensions < EXTENSIONS_BEFORE_REBUILD;
}

/**
 * Index the root's current value: extend its set when it has one that can be extended
 * (`extendable`), else walk from scratch. Returns whether it walked from scratch, which
 * already sees every edit made so far.
 */
function walk(root: Root, slot?: Slot): boolean {
  const known = reaches.get(root);
  if (root.fields !== undefined || !extendable(known)) {
    walkFully(root, slot);
    return true;
  }

  if (slot !== undefined) {
    // Keep an interrupted extension pending, as an interrupted walk stays.
    slot.store.unwalked.add(slot);
  }
  const value = readRoot(root);
  known.value = value;
  known.stale = true;
  known.extensions++;
  interrupted = false;
  extendReach(known, value, slot, null, null);
  if (!interrupted) slot?.store.unwalked.delete(slot);
  return false;
}

function walkFully(root: Root, slot?: Slot): Reach {
  if (slot !== undefined) {
    // Keep an interrupted rebuild pending. Removing old memberships must not
    // make a later write miss a root whose reflection threw partway through.
    slot.store.unwalked.add(slot);
    detach(slot);
  }
  reaches.delete(root);
  const value = readRoot(root);
  const reach: Reach = { value, objects: new WeakSet(), links: new WeakMap(), stale: false, untracked: false, extensions: 0 };
  interrupted = false;
  if (root.fields === undefined || !followFields(reach, value, root.fields, slot)) {
    extendReach(reach, value, slot, null, null);
  }
  reaches.set(root, reach);
  // Interrupted, it stays pending: a proxy that refused now may answer at the next edit.
  if (!interrupted) slot?.store.unwalked.delete(slot);
  return reach;
}

/**
 * Add what `value` reaches to the set, noting where each object was found. `container` and
 * `key` say where `value` itself is stored (an edit's), or `null` for the root's value. An object
 * already in the set is not walked again: what it holds is in the set, and edits below it are
 * recorded as they happen. Its link moves to where it was found now.
 */
function extendReach(reach: Reach, value: unknown, slot: Slot | undefined, container: object | null, key: LinkKey): void {
  // A stored primitive reaches nothing; most stores write one.
  if (!isObject(value)) return;
  reachable(value, (object, from, at) => {
    const found = object === value ? container : from ?? null;
    reach.links.set(object, found === null ? null : { container: found, key: object === value ? key : at });
    if (object !== value && reach.objects.has(object)) return false;
    reach.objects.add(object);
    if (slot !== undefined) {
      hold(slot, object);
    }
    return true;
  }, new Set(), () => {
    reach.untracked = true;
  });
}

/**
 * Put in the set what is read of `value`: itself, and what these fields reach. False where that is not enough, and the
 * whole of it is to be followed: a field may be a getter's, or may lead back to an object of which only some are followed.
 */
function followFields(reach: Reach, value: unknown, fields: Fields, slot: Slot | undefined): boolean {
  const partly = new Map<object, Fields>();
  const whole: { readonly value: unknown; readonly container: object; readonly name: string }[] = [];

  const follow = (object: unknown, read: Fields, container: object | null, name: string | null): boolean => {
    if (!isObject(object)) return true;
    // Reached twice, each time for other fields: rare, and not worth joining them.
    if (partly.has(object)) return false;
    const held = ownFields(object, read);
    if (held === null) {
      if (container === null) return false;
      // `chat.messages.length`: the array counts as a whole, and of the chat still only that field.
      whole.push({ value: object, container, name: name! });
      return true;
    }
    partly.set(object, read);
    reach.links.set(object, container === null ? null : { container, key: name });
    for (const [field, inside] of held) {
      const further = read[field]!;
      if (further === 1) {
        whole.push({ value: inside, container: object, name: field });
      } else if (!follow(inside, further, object, field)) {
        return false;
      }
    }
    return true;
  };

  try {
    if (!follow(value, fields, null, null)) return false;
  } catch {
    // A proxy that does not answer. The walk of the whole notes that, and tries again.
    return false;
  }
  for (const { value: inside, container, name } of whole) {
    extendReach(reach, inside, slot, container, name);
  }
  for (const object of partly.keys()) {
    if (reach.objects.has(object)) return false;
  }
  for (const object of partly.keys()) {
    reach.objects.add(object);
    if (slot !== undefined) hold(slot, object);
  }
  reach.partly = partly;
  return true;
}

/** Whether an edit stored a field of an object of which that one is not read. */
function isUnread(reach: Reach, changed: Changed, edit: Edit): boolean {
  if (reach.partly === undefined || changed.one === null || edit.kind !== 'store' || edit.key === undefined) return false;
  const read = reach.partly.get(changed.one);
  return read !== undefined && !(typeof edit.key === 'string' && Object.prototype.hasOwnProperty.call(read, edit.key));
}

/**
 * Whether the root still reaches `object` along the links its set recorded, each checked against
 * the data as it is now. A link that no longer holds says nothing, and the caller walks again.
 */
function heldThroughLinks(reach: Reach, object: object): boolean {
  let current = object;
  for (let depth = 0; depth < 64; depth++) {
    if (current === reach.value) return true;
    const link = reach.links.get(current);
    if (link === undefined || link === null || link.key === null || link.key === ENTRY) return false;
    const field = ownField(link.container, link.key);
    if (field === undefined || !('value' in field) || field.value !== current) return false;
    current = link.container;
  }
  return false;
}

/** Whether a changed object the set holds is still reached, by its links. */
function stillHeld(reach: Reach, changed: Changed): boolean {
  if (changed.one !== null) return reach.objects.has(changed.one) && heldThroughLinks(reach, changed.one);
  for (const object of changed.many!) {
    if (reach.objects.has(object) && heldThroughLinks(reach, object)) return true;
  }
  return false;
}

/** How an edit changed the data below the objects it changed. */
type Edit =
  /** A store of `added`; `removed` when the old value may have been an object. */
  | { readonly kind: 'store'; readonly added: unknown; readonly removed: boolean; readonly key?: PropertyKey }
  /**
   * Only this argument interval is inserted by the proven array intrinsic. `at`: the index the
   * first of them now sits at, when the method says (`push`, `unshift`).
   */
  | { readonly kind: 'receiver'; readonly added: readonly unknown[]; readonly from: number; readonly to: number; readonly at?: number }
  /** An opaque call or a setter: anything below the changed objects may differ. */
  | { readonly kind: 'unknown' };

function reachesAny(objects: { has(object: object): boolean }, changed: ReadonlySet<object>): boolean {
  for (const object of changed) {
    if (objects.has(object)) return true;
  }
  return false;
}

/**
 * Every observed edit stamps the object it changed with a new time. A reader
 * that keeps the time it last looked at a value can then ask whether the value
 * changed in place since, without being notified of every edit: a component
 * whose parent passes the same `item` again updates only if `item` was edited.
 */
let clock = 0;
const editedAt = new WeakMap<object, number>();

// Until a reader asks for the time, no reader can compare an edit with one, so
// edits need no record. Most programs have no such reader: no props, no row cache.
let timed = false;

/** `key`: the field a store changed, where that is all it changed. */
function stamp(object: object, key?: PropertyKey): void {
  advanceWriteEpoch();
  if (!timed) return;
  if (fieldsAsked) stampField(object, key);
  editedAt.set(object, ++clock);
}

/** When the fields of an object were stored, and when it was last edited in a way that no field tells. */
interface FieldEdits {
  whole: number;
  readonly stored: Map<PropertyKey, number>;
}

/** An object without a record here was edited as a whole at its time in `editedAt`. */
const fieldEdits = new WeakMap<object, FieldEdits>();

/** Set by the first reader that names the fields it reads. Until then a store keeps no more than its object's time. */
let fieldsAsked = false;

/** An object used as a table has as many fields as it has rows: past this many, it counts as edited as a whole. */
const FIELDS_KEPT = 32;

/** Whether `object` is an array, or a revoked proxy, which answers nothing and throws at the question. */
function isArrayOrSilent(object: object): boolean {
  try {
    return arrayIsArray(object);
  } catch {
    return true;
  }
}

/** Note which field the edit changed that gets the next time. */
function stampField(object: object, key: PropertyKey | undefined): void {
  const known = fieldEdits.get(object);
  if (key === undefined) {
    if (known !== undefined) fieldEdits.delete(object);
    return;
  }
  if (known === undefined) {
    // The fields of an array are its items, and those are never read by name (`ownFields`).
    if (isArrayOrSilent(object)) return;
    // What was edited before this record is not known by field.
    fieldEdits.set(object, { whole: editedAt.get(object) ?? 0, stored: new Map([[key, clock + 1]]) });
    return;
  }
  if (known.stored.size >= FIELDS_KEPT && !known.stored.has(key)) {
    known.stored.clear();
    known.whole = clock;
  }
  known.stored.set(key, clock + 1);
}

/** Whether an edit since `time` changed one of these fields of `object` itself. */
function fieldsEdited(object: object, time: number, fields: Fields): boolean {
  if ((editedAt.get(object) ?? 0) <= time) return false;
  const edits = fieldEdits.get(object);
  if (edits === undefined || edits.whole > time) return true;
  for (const name in fields) {
    if ((edits.stored.get(name) ?? 0) > time) return true;
  }
  return false;
}

/** The time a setup is given for its own instead of now (`mutationTimeOf`). */
let earlier: number | null = null;

export function mutationTime(): number {
  timed = true;
  return earlier ?? clock;
}

/**
 * `mutationTime` answers `time` until this is given null: for a component whose instance is made
 * after it was printed (`text-view.ts`, `UnmadeEntry`). It looks at what it was given as of that
 * print, so its own rules find what an edit since then changed.
 */
export function mutationTimeOf(time: number | null): void {
  earlier = time;
}

/**
 * Whether an observed edit since `time` changed `value` or data reachable from it. With `fields`, only what is read of it
 * counts: a message does not go through all the others in its chat to find that it is as it was.
 */
export function mutatedSince(value: unknown, time: number, fields?: Fields): boolean {
  if (fields !== undefined) fieldsAsked = true;
  if (time === clock || !isObject(value)) return false;
  return fields === undefined
    ? editedBelow(value, time, new Set(), false)
    : editedInFields(value, time, fields, new Set());
}

function editedInFields(value: unknown, time: number, fields: Fields, seen: Set<object>): boolean {
  if (!isObject(value)) return false;
  let held: ReturnType<typeof ownFields> = null;
  try {
    held = ownFields(value, fields);
  } catch {
    // A proxy that does not answer has no data to look at, there either.
  }
  if (held === null) return editedBelow(value, time, seen, false);
  if (fieldsEdited(value, time, fields)) return true;
  return held.some(([name, inside]) => {
    const further = fields[name]!;
    return further === 1
      ? isObject(inside) && editedBelow(inside, time, seen, false)
      : editedInFields(inside, time, further, seen);
  });
}

/** An unreadable subtree rules out advancing a cached row's timestamp. */
export function rowNeedsEvaluation(value: unknown, time: number): boolean {
  return time !== clock && isObject(value) && editedBelow(value, time, new Set(), true);
}

/** Passed to `rowList.map`/`from` for pure non-closed row reuse so `row-list.ts` never statically imports `mutation.ts`. */
export const reuseRow = Object.freeze({
  time: mutationTime,
  needs: rowNeedsEvaluation,
});

function editedBelow(value: object, time: number, seen: Set<object>, uncertain: boolean): boolean {
  try {
    return editedWithin(value, time, seen, uncertain);
  } catch {
    return uncertain;
  }
}

function editedWithin(value: object, time: number, seen: Set<object>, uncertain: boolean): boolean {
  if (seen.has(value)) return false;
  seen.add(value);
  if ((editedAt.get(value) ?? 0) > time) return true;
  const below = (item: unknown) => isObject(item) && editedBelow(item, time, seen, uncertain);
  if (value instanceof Map) {
    let found = false;
    Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
      found ||= below(key) || below(item);
    });
    if (found) return true;
  }
  if (value instanceof Set) {
    let found = false;
    Set.prototype.forEach.call(value, (item: unknown) => {
      found ||= below(item);
    });
    if (found) return true;
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if ('value' in descriptor && below(descriptor.value)) return true;
  }
  return false;
}

/**
 * What an edit changed: `one` object (a store, delete or proven receiver edit),
 * or the set `many` an observation found changed. Stores run once per written
 * element, so the single-object form allocates no set.
 */
interface Changed {
  readonly one: object | null;
  readonly many: ReadonlySet<object> | null;
}

function reachesChanged(objects: { has(object: object): boolean }, changed: Changed): boolean {
  return changed.one !== null ? objects.has(changed.one) : reachesAny(objects, changed.many!);
}

/** The notifiers an edit already called: none, one, or several. */
type Direct = (() => void) | readonly (() => void)[] | null;

function calledDirectly(direct: Direct, notify: () => void): boolean {
  if (direct === null) return false;
  return typeof direct === 'function' ? direct === notify : direct.includes(notify);
}

/**
 * A root the edit already notified through its own binding needs no walk to
 * be found: it stays unwalked until an edit through another binding.
 */
function notifiedDirectly(root: Root, direct: Direct): boolean {
  return calledDirectly(direct, root.notify) || (root.direct !== undefined && calledDirectly(direct, root.direct));
}

/** The roots in `store` that may hold a changed object. */
function candidates(store: RootIndex, changed: Changed, direct: Direct, owned: boolean): Iterable<Slot> | null {
  // An owned object is reachable only through its own binding (`ownedTarget`), so no root
  // still to be walked can hold it: walking them now would only build an index this edit does
  // not need. The next edit of an object that is not owned walks them, as it would anyway.
  for (const slot of owned ? [] : store.unwalked) {
    const root = slot.root;
    if (root === null) store.unwalked.delete(slot);
    // A root the edit already notified needs no walk to be found (`notifiedDirectly`).
    else if (!notifiedDirectly(root, direct)) walk(root, slot);
  }
  // Copied before notifying: walks and records change these buckets.
  if (changed.one !== null) {
    const held = store.holders.get(changed.one);
    return held !== undefined && held.size > 0 ? [...held] : null;
  }
  const all = new Set<Slot>();
  for (const object of changed.many!) {
    for (const slot of store.holders.get(object) ?? []) all.add(slot);
  }
  return all;
}

/**
 * Notify every root whose data includes a changed object, then record the edit.
 * `direct` are the notifiers the edit already called for the bindings it was
 * written through (`data[i].label = …` calls `data`'s).
 */
function notifyAliases(
  changed: Changed, edit: Edit, direct: Direct = null, owned = false, applications = editedApplications(),
): void {
  if (changed.many !== null && changed.many.size === 0) return;
  const callbacks = new Set<() => void>();
  const active = getActiveApplicationRuntime();
  for (const runtime of applications) {
    // Only `watchMutationRoots` creates the components' index: a program without one keeps none.
    const components = runtime.state.extensions.get('aw:mutation-roots') as RootStore | undefined;
    if (components === undefined || components.entities.size === 0) continue;
    if (runtime === active) {
      notifyHolders(components, changed, edit, direct, owned, callbacks);
    } else {
      runInApplicationRuntime(runtime, () => notifyHolders(components, changed, edit, direct, owned, callbacks));
    }
  }
  checkUnreportedWrites();
  notifyHolders(sharedIndex, changed, edit, direct, owned, callbacks);
  for (const notify of callbacks) notify();
}

/**
 * The applications whose components may show what the program edits. In a page, all of them: past an `await`, nothing says
 * which one the code belongs to, so an edit there was not seen by an application other than the page's first (a native app,
 * a page's piece that a server rendered). A server keeps each request's application across an `await`, and to itself.
 */
function editedApplications(): readonly ApplicationRuntime[] {
  const active = getActiveApplicationRuntime();
  if (liveRuntimes.length === 1 && liveRuntimes[0] === active || isRequest(active)) return [active];
  return liveRuntimes.filter((runtime) => !isRequest(runtime));
}

/** Whether `runtime` is one request's on a server. */
function isRequest(runtime: ApplicationRuntime): boolean {
  return runtime.state.environment.mode.startsWith('server-');
}

/** Record the edit in the roots of `store` that reach a changed object, and add their notifiers to `callbacks`. */
function notifyHolders(
  store: RootIndex, changed: Changed, edit: Edit, direct: Direct, owned: boolean, callbacks: Set<() => void>,
): void {
  for (const slot of candidates(store, changed, direct, owned) ?? []) {
    // A shared root can be collected while this runs, so it is read once.
    const root = slot.root;
    if (root === null || !notifies(root, changed, edit, slot)) continue;
    if (!notifiedDirectly(root, direct)) callbacks.add(root.notify);
    // After an unknown edit, walk again before the next lookup.
    if (!reaches.has(root)) store.unwalked.add(slot);
  }
}

/** Whether `root` reaches a changed object; keeps its reach (and index) up to date. */
function notifies(root: Root, changed: Changed, edit: Edit, slot?: Slot): boolean {
  // A root that now holds another value is indexed again (`walk`): extended from its new
  // value, or walked from scratch, which already sees the edit.
  const known = reaches.get(root);
  const fresh = known === undefined || !Object.is(known.value, readRoot(root)) ? walk(root, slot) : false;
  let reach = reaches.get(root)!;
  if (!reachesChanged(reach.objects, changed) || isUnread(reach, changed, edit)) return false;
  if (fresh) return true;

  // An edit of the root's own value is a hit however stale the rest of the set
  // is; a hit on an object it may have dropped is checked along its links, and
  // walked again only when they no longer hold.
  const ownValue = isObject(reach.value)
    && (changed.one !== null ? changed.one === reach.value : changed.many!.has(reach.value));
  if (reach.stale && !ownValue && !stillHeld(reach, changed)) {
    reach = walkFully(root, slot);
    return reachesChanged(reach.objects, changed);
  }
  record(root, reach, changed, edit, slot);
  return true;
}

function record(root: Root, reach: Reach, changed: Changed, edit: Edit, slot?: Slot): void {
  if (edit.kind === 'unknown' || edit.kind === 'receiver' && reach.untracked || reach.partly !== undefined && addsObjects(edit)) {
    // Native methods can move a getter's result into an own data element.
    // A descriptor-only reach cannot enumerate those additions in advance.
    // And what is added may lead back to an object of which only some fields are followed.
    reaches.delete(root);
    return;
  }
  // Incremental indexing can encounter the same reflection failures as a full
  // walk. A successful update clears this guard; a throw leaves a full retry.
  slot?.store.unwalked.add(slot);
  // The changed object is the container of what the edit added, when it is one object.
  const container = changed.one;
  if (edit.kind === 'receiver') {
    // Do not index the temporary arguments array, converting parameters or a
    // comparator: none of those containers become data owned by the receiver.
    for (let index = edit.from; index < edit.to; index++) {
      const key = container !== null && edit.at !== undefined ? String(edit.at + index - edit.from) : null;
      extendReach(reach, edit.added[index], slot, key === null ? null : container, key);
    }
  } else {
    const key = container !== null && edit.key !== undefined ? edit.key : null;
    extendReach(reach, edit.added, slot, key === null ? null : container, key);
  }
  slot?.store.unwalked.delete(slot);
  if (edit.kind === 'receiver' || edit.removed) reach.stale = true;
}

function addsObjects(edit: Exclude<Edit, { kind: 'unknown' }>): boolean {
  return edit.kind === 'store' ? isObject(edit.added) : edit.added.slice(edit.from, edit.to).some(isObject);
}

function isObject(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

/**
 * What storing at `object[key]` will do to the data, read before the store.
 * Descriptors are read so that no getter runs; a setter can do anything.
 */
function storeEdit(object: object, key: PropertyKey, value: unknown): Edit {
  try {
    // Shrinking an array drops its elements without touching their descriptors.
    if (Array.isArray(object) && key === 'length') return { kind: 'store', added: undefined, removed: true };
    for (let owner: object | null = object; owner !== null; owner = Object.getPrototypeOf(owner)) {
      const descriptor = Object.getOwnPropertyDescriptor(owner, key);
      if (descriptor === undefined) continue;
      if (!('value' in descriptor)) return { kind: 'unknown' };
      // An inherited data field is shadowed by a new own field.
      const removed = owner === object && isObject(descriptor.value);
      return { kind: 'store', added: value, removed, key };
    }
    return { kind: 'store', added: value, removed: false, key };
  } catch {
    // The store itself is the authored code's to attempt.
    return { kind: 'unknown' };
  }
}

/** The one field an edit changed, or undefined where it may have changed more: a setter stores where it likes. */
function storedKey(edit: Edit): PropertyKey | undefined {
  return edit.kind === 'store' ? edit.key : undefined;
}

/** The own field, or none when a proxy will not say (see `reachable`). */
function ownField(object: object, key: PropertyKey): PropertyDescriptor | undefined {
  try {
    return Object.getOwnPropertyDescriptor(object, key);
  } catch {
    return undefined;
  }
}

/**
 * One object's own state, with child objects by identity. Data descriptors
 * avoid running getters merely to check for a mutation.
 */
function snapshot(object: object): unknown[] {
  try {
    return readSnapshot(object);
  } catch {
    return [object];
  }
}

/**
 * Whether `object` still is as `prior`, its earlier snapshot, says: the same answer as comparing
 * with a new snapshot, without making one. Most comparisons find nothing changed, and a new
 * snapshot of each object was most of what they cost.
 */
function unchanged(object: object, prior: readonly unknown[]): boolean {
  // Only a plain object's or an array's contents are all in its properties (`readSnapshot`).
  if (prior[2] !== PLAIN) return !differs(prior, snapshot(object));
  try {
    return samePlain(object, prior);
  } catch {
    return false;
  }
}

/** `unchanged` for an object whose properties are all it holds: the order is `readSnapshot`'s. */
function samePlain(object: object, prior: readonly unknown[]): boolean {
  if (Object.getPrototypeOf(object) !== prior[1]) return false;
  const keys = Reflect.ownKeys(object);
  if (keys.length !== prior[3]) return false;
  let at = 4;
  for (const key of keys) {
    if (prior[at] !== key) return false;
    const descriptor = Object.getOwnPropertyDescriptor(object, key)!;
    if (prior[at + 1] !== descriptor.enumerable || prior[at + 2] !== descriptor.configurable) return false;
    if ('value' in descriptor) {
      if (prior[at + 3] !== descriptor.writable || !Object.is(prior[at + 4], descriptor.value)) return false;
    } else if (prior[at + 3] !== descriptor.get || prior[at + 4] !== descriptor.set) {
      return false;
    }
    at += 5;
  }
  return true;
}

/** A snapshot's third entry where the object's properties are all it holds. */
const PLAIN = null;

/** Most objects are one of these, and need not be asked what else they are. */
function isPlain(object: object, proto: unknown): boolean {
  return (proto === objectProto || proto === arrayProto) && !ArrayBuffer.isView(object);
}

/** `readSnapshot` for a plain object or array, which is most of them: how long it gets is known, so it is made at once. */
function readPlainSnapshot(object: object, proto: unknown): unknown[] {
  const keys = Reflect.ownKeys(object);
  const count = keys.length;
  const result = new Array<unknown>(4 + count * 5);
  result[0] = object;
  result[1] = proto;
  result[2] = PLAIN;
  result[3] = count;
  for (let index = 0, at = 4; index < count; index++, at += 5) {
    const key = keys[index]!;
    const descriptor = Object.getOwnPropertyDescriptor(object, key)!;
    result[at] = key;
    result[at + 1] = descriptor.enumerable;
    result[at + 2] = descriptor.configurable;
    if ('value' in descriptor) {
      result[at + 3] = descriptor.writable;
      result[at + 4] = descriptor.value;
    } else {
      result[at + 3] = descriptor.get;
      result[at + 4] = descriptor.set;
    }
  }
  return result;
}

function readSnapshot(object: object): unknown[] {
  const proto = Object.getPrototypeOf(object);
  if (isPlain(object, proto)) return readPlainSnapshot(object, proto);
  const result: unknown[] = [object, proto];
  if (object instanceof Map) {
    result.push('map', object.size);
    Map.prototype.forEach.call(object, (value: unknown, key: unknown) => result.push(key, value));
  } else if (object instanceof Set) {
    result.push('set', object.size);
    Set.prototype.forEach.call(object, (item: unknown) => result.push(item));
  } else if (object instanceof Date) {
    result.push(Date.prototype.getTime.call(object));
  } else if (ArrayBuffer.isView(object)) {
    const bytes = new Uint8Array(object.buffer, object.byteOffset, object.byteLength);
    result.push(bytes.length, ...bytes);
  } else if (object instanceof ArrayBuffer) {
    result.push(object.byteLength, ...new Uint8Array(object));
  } else if (object instanceof WeakMap || object instanceof WeakSet) {
    // Its entries cannot be listed, so an edit cannot be seen: a call that reaches one
    // may have made one, and a new object here never compares equal. Not during a
    // render, where `cache.set(key, compute())` fills a cache and reporting would loop.
    result.push('weak', isBuilding() && !isEffectInvocation() ? null : {});
  } else {
    result.push(PLAIN);
  }
  const keys = Reflect.ownKeys(object);
  result.push(keys.length);
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]!;
    const descriptor = Object.getOwnPropertyDescriptor(object, key)!;
    result.push(key, descriptor.enumerable, descriptor.configurable);
    if ('value' in descriptor) result.push(descriptor.writable, descriptor.value);
    else result.push(descriptor.get, descriptor.set);
  }
  return result;
}

interface Observation { finish<T>(result: T): T; recover(): void }
interface MutationStore {
  /** The observations still open, each with its number: how many had been opened before it. */
  readonly pending: Map<WeakRef<Observation>, number>;
  readonly unrecovered: Map<WeakRef<Observation>, Observation>;
  /** Calls of compiled functions still running, innermost last (`observeCompiled`). */
  readonly compiled: CompiledCall[];
  /** How many observations have been opened. A guard notes it, and what a throw left open has a number from there on (`recoverSince`). */
  opened: number;
  queued: boolean;
}

function mutationStore(): MutationStore {
  const kernelState = (active.runtime ?? getActiveApplicationRuntime()).state;
  let current = kernelState.mutations as MutationStore | undefined;
  if (current === undefined) {
    current = {
      pending: new Map(),
      unrecovered: new Map(),
      compiled: [],
      opened: 0,
      queued: false,
    };
    kernelState.mutations = current;
  }
  return current;
}

function recoverObservation(state: MutationStore, reference: WeakRef<Observation>): void {
  const observation = state.unrecovered.get(reference) ?? reference.deref();
  if (observation === undefined) {
    state.pending.delete(reference);
  } else {
    observation.recover();
  }
  state.unrecovered.delete(reference);
}

function recoverPending(state: MutationStore): void {
  // A boundary of the app's code ended or resumed since the last check (`foreignBoundary`).
  if (checkDue) checkTouchable();
  for (const reference of state.pending.keys()) {
    recoverObservation(state, reference);
  }

  // A compiled call can still be running here: `flushWritesBeforeAwait` recovers before an
  // `await` inside it. So report what changed so far and keep it open, as `recover` does.
  for (const call of state.compiled) {
    call.check(false);
  }
}

export function recoverMutations(): void {
  recoverPending(mutationStore());
}

/** One task recovery per application; successful calls leave no payload behind. */
function scheduleRecovery(state = mutationStore()): void {
  if (state.queued || (state.pending.size === 0 && state.compiled.length === 0 && !checkDue)) {
    return;
  }
  const runtime = getActiveApplicationRuntime();
  state.queued = true;
  globalThis.queueMicrotask(() => {
    state.queued = false;
    runInApplicationRuntime(runtime, () => {
      recoverPending(state);

      // A compiled call is synchronous, so one still open at a microtask was left by a throw.
      // `recoverPending` just reported its edits; nothing can finish it now.
      state.compiled.length = 0;
    });
  });
}

export function resumeMutations(): void {
  // App code resumes after an `await`: what foreign code did meanwhile is checked when it yields.
  foreignBoundary();
  scheduleRecovery();
}

export function captureMutationScope(): () => void {
  const state = mutationStore();
  const { opened } = state;
  const depth = state.compiled.length;
  return () => recoverSince(state, opened, depth);
}

/** Report what the calls edited that a caught throw left open: those that began when `opened` had been and `depth` compiled ones were running. */
function recoverSince(state: MutationStore, opened: number, depth: number): void {
  for (const [reference, number] of state.pending) {
    if (number >= opened) recoverObservation(state, reference);
  }

  // Compiled calls opened inside the guarded block and still open were left by the throw
  // this boundary caught: report their edits and close them.
  closeAbove(state.compiled, depth);
}

/**
 * The call of a function the compiler compiled (`wiki3/plan.md`, step 1). Its code reports
 * every edit it makes through a barrier (`mutationTarget`, `deleteMutation`, `editArray`,
 * or an observation of a foreign call it makes), so no snapshot is needed. What is left to
 * answer is whether an edit made while it ran reached one of the caller's reads, whose
 * readers the barriers may not know: a prop, a parameter, a name in a nested block.
 *
 * The edit clock answers that. A call that edits nothing leaves the clock where it was and
 * costs one comparison per read; otherwise `mutatedSince` looks for a newer stamp below
 * each read. Looking after the call is enough: an edit that detached an object also stamped
 * the object it was detached from, which the read still reaches.
 */
class CompiledCall {
  private values: unknown[];
  private since: number;

  constructor(
    private readonly reads: readonly (() => unknown)[],
    private readonly notify: readonly (() => void)[],
    readonly state: MutationStore,
    values = reads.map((read) => read()),
    /** Whether the call was handed anything it could edit (`holdsNoData`). */
    private readonly mayEdit = true,
  ) {
    this.values = values;
    this.since = mutationTime();
  }

  finish<T>(result: T): T {
    const stack = this.state.compiled;
    const index = stack.lastIndexOf(this);

    // A microtask cannot pass while a synchronous call runs, so the only way to have left the
    // stack already is a recovery that closed this call as abandoned and reported it.
    // Unless this is not a compiled call, whose arguments may have awaited something since it was opened.
    if (index < 0) {
      if (!this.mayEdit) this.check(true);
      return result;
    }

    // Calls opened after this one and still open threw, and this call caught it.
    closeAbove(stack, index + 1);
    stack.length = index;

    if (!this.mayEdit || !isPromiseLike(result)) {
      this.check(true);
      return result;
    }

    // A function that is not `async` can still return a promise whose callbacks edit later.
    // Those callbacks are compiled too and report to the data's roots; the caller's reads
    // are checked once more when the promise settles. The side chain marks it handled, as
    // `observeMutation` does, so a rejection reaches whoever awaits the caller's promise.
    this.check(false);
    const settle = () => this.check(true);
    result.then(settle, settle);
    return result;
  }

  check(final: boolean): void {
    for (let index = 0; index < this.reads.length; index++) {
      const value = this.reads[index]!();
      const replaced = !Object.is(value, this.values[index]);

      if (replaced || this.isEdited(value)) {
        this.notify[index]!();
      }
      if (!final) {
        this.values[index] = value;
      }
    }

    if (!final) {
      this.since = clock;
    }
  }

  /** Whether something `value` reaches was edited since the call began. */
  private isEdited(value: unknown): boolean {
    return this.mayEdit && clock !== this.since && mutatedSince(value, this.since);
  }
}

/** Close the calls from `depth` up, innermost first, reporting what each one changed. */
function closeAbove(stack: CompiledCall[], depth: number): void {
  for (let index = stack.length - 1; index >= depth; index--) {
    stack[index]!.check(true);
  }
  if (stack.length > depth) {
    stack.length = depth;
  }
}

/**
 * Observe the call of a compiled function: `observeCompiled(reads, notify).finish(call)`.
 * `reads[i]` gives a value the call receives and `notify[i]` tells that value's readers.
 */
export function observeCompiled(
  reads: readonly (() => unknown)[],
  notify: readonly (() => void)[],
): { finish<T>(result: T): T } {
  return opened(new CompiledCall(reads, notify, mutationStore()));
}

/** Put a call on the stack of those still running. */
function opened(call: CompiledCall): CompiledCall {
  call.state.compiled.push(call);
  // Recovery closes a call a throw left open; one queued task per turn, whatever the count.
  scheduleRecovery(call.state);
  return call;
}

/** Whether nothing of an app's can be in `value`. */
function holdsNoData(value: unknown): boolean {
  return value === null || (typeof value !== 'object' && typeof value !== 'function') || isRefNode(value) || isHandle(value);
}

recoveryHooks.recoverMutations = recoverMutations;
recoveryHooks.checkForeign = checkTouchable;
recoveryHooks.foreignBoundary = foreignBoundary;
recoveryHooks.checkForeignIfDue = checkForeignIfDue;
recoveryHooks.touchedByForeign = makeTouchable;
recoveryHooks.noteOutsideCaller = noteOutsideCaller;
recoveryHooks.resumeMutations = resumeMutations;
recoveryHooks.captureMutations = captureMutationScope;
recoveryHooks.recoverMutationsSince = (opened, depth) => {
  const state = getActiveApplicationRuntime().state.mutations as MutationStore | undefined;
  if (state !== undefined) recoverSince(state, opened, depth);
};

/**
 * The native promise an `async` function returns. Only that: a data value such as a
 * `$fetch` resource can have its own `then`, and must come back from the call unchanged.
 */
function isPromiseLike(value: unknown): value is Promise<unknown> {
  return value instanceof Promise;
}

function differs(prior: readonly unknown[], after: readonly unknown[]): boolean {
  if (prior.length !== after.length) return true;
  for (let index = 0; index < prior.length; index++) {
    if (!Object.is(prior[index], after[index])) return true;
  }
  return false;
}

/**
 * Objects foreign code can touch: code the compiler does not compile, such as a package, code run
 * from text or a third-party script (`compiler/src/features/handlers/foreign-values.ts`).
 *
 * Foreign code may keep what reaches it and change it whenever it runs again, through any later
 * call or any getter of something it made, under whatever names the program uses then. So the
 * runtime keeps every object that crosses between the program and foreign code, in either
 * direction (`makeTouchable`): what a foreign call is handed and returns, what a promise it
 * returned resolves to, what it passes to a callback, what the program stores into an object it
 * can touch, and what a package import or a global no host defines holds (`watchForeign`). With
 * each, everything it reaches then, and later: a kept child stays touchable after its container
 * lets it go.
 *
 * Each touchable object keeps a snapshot of its contents. At each boundary of the app's own code
 * (a listener, timer or callback returning, an `await` suspending or resuming) what may have
 * changed is compared with it, and what did change is reported as an edit would be, in every live
 * application runtime (`checkTouchable`). Only what changed: reporting the rest would make values
 * derived from it recompute and drop in-place edits made since. The program's own edits keep the
 * snapshot current (`editTouchable`). Weak: what nothing else holds is forgotten.
 *
 * What a boundary compares follows what ran, not how much the packages hold. Only foreign code
 * changes touchable data unreported, so:
 * - where foreign code ran since the last check (`foreignRan`), everything it can touch is
 *   compared at once, and the page shows its changes as the callback returns;
 * - where none did, only the objects that crossed or changed most recently are (`recent`). The
 *   rest are compared a slice at a time afterwards (`compareLater`), which finds what foreign code
 *   changed on its own schedule, or where nothing showed that it ran (a conversion, a getter
 *   behind a prop).
 * Until 2026-12-24 every boundary compared everything: an app importing a schema library and an
 * icon set read 940 objects at every click, key press, timer and `await`, 44 ms each time in a
 * phone's interpreter, for code that never ran.
 *
 * Not while a computation runs (a render or an effect): a getter run there is its own edit, and
 * reporting it would wake the render again. It is reported at the next boundary.
 */
const touchable = new Set<WeakRef<object>>();

/** A touchable object's place in `touchable`, and its contents when last compared. */
interface Baseline {
  readonly reference: WeakRef<object>;
  contents: unknown[];
}

// Held by the object itself, never by `touchable`: a snapshot holds its object.
const baselines = new WeakMap<object, Baseline>();
const forgetTouchable = new FinalizationRegistry<WeakRef<object>>((reference) => {
  forget(reference);
});

/** The touchable objects that are the program's own, handed to foreign code: not what foreign code made. */
const handedOver = new Set<WeakRef<object>>();

/** How many objects a boundary compares when no foreign code ran, and one later slice does. */
const SLICE = 32;
/** The pause between two slices, in milliseconds: comparing takes a few hundredths of the time. */
const PAUSE = 32;
/** The most slices a round takes, so that however much there is, it is over in about a second. */
const SLICES = 32;
/** The touchable objects that crossed or changed most recently, latest last; at most `SLICE`. */
const recent = new Set<WeakRef<object>>();

function forget(reference: WeakRef<object>): void {
  touchable.delete(reference);
  recent.delete(reference);
  handedOver.delete(reference);
}

function noteRecent(reference: WeakRef<object>): void {
  recent.delete(reference);
  recent.add(reference);
  if (recent.size > SLICE) recent.delete(recent.values().next().value!);
}

/**
 * Objects and functions that came from foreign code: what a package import holds, what a foreign
 * call returned. The compiler cannot trace every callee (`props.store.add(item)`), and most it
 * cannot trace are the program's own (`props.onPick(item)`); here the runtime knows which.
 */
const madeByForeign = new WeakSet<object>();

/** Foreign code may have run since everything touchable was last compared. */
let foreignRan = false;

/**
 * The program stored in an object foreign code made. If that is a proxy (`reactive(state)`), a trap
 * ran and may have changed what the program handed over; if it is plain data (`schema.parse(form)`),
 * nothing did. So a boundary compares what the program handed over, and leaves what the packages
 * themselves made to the later slices.
 */
let foreignMayHaveRun = false;

/** Foreign code was handed a function, so it may call into the program whenever it runs. */
let foreignHoldsFunction = false;

/**
 * Foreign code ran, or may have. Inside a computation nothing is compared until the next boundary
 * and what a render runs (`clsx(…)`, `format(date)`) runs in every render, so there the changes
 * are left to the later slices.
 */
function noteForeignRun(): void {
  if (comparing) return;
  if (tracking() || isBuilding()) compareLater();
  else foreignRan = true;
}

/** The program's code runs from outside it: foreign code called it, if it ever got a function. */
function noteOutsideCaller(): void {
  if (foreignHoldsFunction) noteForeignRun();
}
/**
 * The live application runtimes. Each is told what changed: any of them may read touchable data,
 * a package's object included, whichever runtime first made it touchable. An array, not a `Set`,
 * which would keep finished server renders alive (`pendingResets`, `build-scope.ts`).
 */
const liveRuntimes: ApplicationRuntime[] = [getActiveApplicationRuntime()];
onRuntimeCreated((runtime) => {
  liveRuntimes.push(runtime);
});
onRuntimeDisposed((runtime) => {
  const at = liveRuntimes.lastIndexOf(runtime);
  if (at >= 0) liveRuntimes.splice(at, 1);
});
/** A module's package imports and globals no host defines, and what they held when last read. */
interface ForeignSource {
  readonly read: () => readonly unknown[];
  held: readonly unknown[];
}
const foreignSources: ForeignSource[] = [];
/** A boundary of the app's code passed since the last check: one is due at the next recovery. */
let checkDue = false;
/** A stretch of the app's own code began, and has not come to its end. */
let stretchOpen = false;

/**
 * Add `value`, and what it reaches, to the objects foreign code can touch. A function's own
 * properties are not followed: a module namespace's functions hold no program data. Nor are
 * `WeakMap` and `WeakSet`, whose contents cannot be compared.
 *
 * What a touchable object holds is touchable too, as of its snapshot: an edit through a barrier
 * makes what it stores touchable (`editTouchable`), and any other change is found by the next
 * check, which follows the changed object again (`checkTouchable`). So the walk stops at an object
 * already touchable, other than `value` itself, whose contents are followed every time.
 *
 * `foreign`: the value came from foreign code, so what is new in it is that code's
 * (`madeByForeign`), its functions included.
 */
function makeTouchable(value: unknown, foreign = false): void {
  if (!isObject(value)) return;
  // The walk reads as a check does (`comparing`).
  const outer = comparing;
  comparing = true;
  try {
    walkTouchable(value, foreign);
  } finally {
    comparing = outer;
  }
}

function walkTouchable(value: object, foreign: boolean): void {
  // One walk, one record of what it has seen, even across a proxy's target: a target that reaches
  // its proxy again is not walked again. What is handed is followed every time, and so is the
  // target of a proxy that is handed.
  const seen = new Set<object>();
  const handed = new Set<object>([value]);
  const visit: Visit = (object) => {
    // Before anything else reads it: even `instanceof` runs a proxy's `getPrototypeOf` trap.
    const target = proxyTargets.get(object);
    if (target !== undefined) {
      if (handed.has(object)) handed.add(target);
      reachable(target, visit, seen);
      return false;
    }
    if (object instanceof WeakMap || object instanceof WeakSet || hostObject(object)) return false;
    const known = baselines.get(object);
    // Already touchable, it may be the program's own, handed over before.
    if (foreign && known === undefined) madeByForeign.add(object);
    if (handed.has(object)) {
      if (known !== undefined) noteRecent(known.reference);
      else if (typeof object !== 'function') register(object);
      return true;
    }
    if (typeof object === 'function' || known !== undefined) return false;
    register(object);
    return true;
  };
  reachable(value, visit, seen);
}

/**
 * The page's own objects, which hold no program data and reach the whole page: the global object
 * and a DOM node (a node's tree is the renderer's to change). Data foreign code keeps on them
 * reaches the program through the reads the compiler marks, not through them.
 */
function hostObject(object: object): boolean {
  if (object === globalThis) return true;
  const node = (globalThis as { Node?: abstract new () => object }).Node;
  return typeof node === 'function' && object instanceof node;
}

function register(object: object): void {
  const reference = new WeakRef(object);
  baselines.set(object, { reference, contents: snapshot(object) });
  touchable.add(reference);
  if (!madeByForeign.has(object)) handedOver.add(reference);
  noteRecent(reference);
  forgetTouchable.register(object, reference);
}

/**
 * The program edits `object` through a barrier. When it is touchable, what the edit stores becomes
 * touchable before foreign code can read it, and the snapshot follows the program's edit unless
 * foreign code changed the object since the last check, which that check must still report.
 */
function editTouchable(object: object, stored: readonly unknown[], apply: () => void): void {
  // Before the store reads anything: an object foreign code made may be its proxy, whose traps the
  // store runs, and nothing tells a proxy from the object it stands for.
  if (madeByForeign.has(object)) foreignMayHaveRun = true;
  const baseline = baselines.get(object);
  if (baseline === undefined) {
    apply();
    return;
  }
  for (const value of stored) makeTouchable(value);
  const untouched = unchanged(object, baseline.contents);
  apply();
  if (untouched) baseline.contents = snapshot(object);
}

/** A read or store of a property of an object foreign code made runs its getter or setter, where it has one. */
function noteForeignAccessor(object: unknown, property: PropertyKey): void {
  if (!isObject(object) || !madeByForeign.has(object)) return;
  try {
    for (let holder: object | null = object; holder !== null; holder = Object.getPrototypeOf(holder)) {
      const found = ownField(holder, property);
      if (found === undefined) continue;
      if (!('value' in found)) noteForeignRun();
      return;
    }
  } catch {
    // A proxy's trap ran, and threw. The store itself is the program's to try.
    noteForeignRun();
  }
}

/**
 * A module's package imports and globals no host defines, as one read
 * (`compiler/src/features/handlers/foreign-values.ts`): what they hold is foreign code's, and a
 * global a script defines later is found at the next check.
 */
export function watchForeign(read: () => readonly unknown[]): void {
  const held = read();
  foreignSources.push({ read, held });
  for (const value of held) makeTouchable(value, true);
}

/**
 * Read the watched imports and globals again. `follow`: each value is followed again too, since a
 * function's own properties are in no snapshot. Otherwise only one that now holds another value
 * is, such as a global a script just defined.
 */
function readForeignSources(follow: boolean): void {
  for (const source of foreignSources) {
    const held = source.read();
    for (let index = 0; index < held.length; index++) {
      if (follow || !Object.is(held[index], source.held[index])) makeTouchable(held[index], true);
    }
    source.held = held;
  }
}

/**
 * Reading touchable data runs code: a proxy's traps, a global's getter. When that code is the
 * app's, its callback boundary would begin a check while this one reads, and schedule another for
 * the next microtask, which reads it again: a loop. So a boundary inside the check's own reading
 * is none.
 */
let comparing = false;

/**
 * A boundary of the app's code begins (`enterListener`) or resumes after an `await`. Its end
 * checks; if it throws first, a recovery does: the write batch's, which a listener has already
 * queued (`checkForeignIfDue`), or this module's, which a resume queues (`resumeMutations`).
 * Neither queues another microtask for this.
 */
function foreignBoundary(): void {
  if (comparing || (touchable.size === 0 && foreignSources.length === 0)) return;
  checkDue = true;
  stretchOpen = true;
}

function checkForeignIfDue(): void {
  if (!checkDue) return;
  // The stretch threw before its end, perhaps out of foreign code, whose run is noted after what
  // it gives (`fromForeign`).
  if (stretchOpen) foreignRan = true;
  checkTouchable();
}

/**
 * The app's code yields: report what foreign code changed. Everything it can touch is compared
 * where it ran, or where that is little; otherwise what crossed or changed most recently, and the
 * rest later.
 */
function checkTouchable(): void {
  if (comparing) return;
  // Not inside a computation: the check stays due, for the next boundary or recovery to make.
  if (tracking() || isBuilding()) return;
  checkDue = false;
  stretchOpen = false;
  if (touchable.size === 0 && foreignSources.length === 0) return;
  const mayHaveRun = foreignMayHaveRun;
  foreignMayHaveRun = false;
  if (foreignRan || touchable.size <= SLICE) {
    foreignRan = false;
    // Nothing is left for the later slices: this compares it all.
    left = 0;
    compareAndReport(touchable, true);
  } else {
    compareAndReport(mayHaveRun ? new Set([...handedOver, ...recent]) : recent, false);
    compareLater();
  }
}

/**
 * A call that was handed nothing to edit ends (`observeMutation`): report what else it changed of
 * what foreign code can touch, before the program's next statement reads it. `everything`: foreign
 * code ran. Otherwise the callee is most likely the program's own, which reports its own edits: all
 * is compared only where it is little, and the boundary that the call made due sees to the rest.
 */
function checkRegistry(everything: boolean): void {
  if (comparing || tracking() || isBuilding() || (touchable.size === 0 && foreignSources.length === 0)) return;
  const all = everything || touchable.size <= SLICE;
  compareAndReport(all ? touchable : recent, all);
}

/**
 * Compare the touchable objects in `references` with their snapshots, and report those that
 * changed in every live runtime. What a changed object holds now becomes touchable too.
 */
function compareAndReport(references: Iterable<WeakRef<object>>, everything: boolean): void {
  const changed = new Set<object>();
  comparing = true;
  try {
    readForeignSources(everything);
    // Copied: comparing can register objects, and noting one as recent moves it.
    for (const reference of [...references]) {
      const object = reference.deref();
      if (object === undefined) {
        forget(reference);
        continue;
      }
      const baseline = baselines.get(object)!;
      if (unchanged(object, baseline.contents)) continue;
      baseline.contents = snapshot(object);
      changed.add(object);
    }
    // Noted as recent as well: what changed once is likely to change again.
    for (const object of changed) makeTouchable(object);
  } finally {
    comparing = false;
  }
  if (changed.size === 0) return;
  for (const object of changed) stamp(object);
  // Copied: what an application runs when it hears of a change can start or end one.
  for (const runtime of [...liveRuntimes]) {
    runInApplicationRuntime(runtime, () => notifyAliases({ one: null, many: changed }, { kind: 'unknown' }, null, false, [runtime]));
  }
}

/** Objects still to compare before every one has been since `compareLater` was last asked. */
let left = 0;
/** Where the later slices have got to in `touchable`, which they go round. */
let round: Iterator<WeakRef<object>> | undefined;
let sliceQueued = false;
/** The timer as this module found it: a test's fake clock must not be asked to run the slices. */
const startTimer = globalThis.setTimeout;

/**
 * Compare every touchable object once more, a slice at a time with a pause after each, so that it
 * never holds up the page. Asked for again meanwhile, it goes on until all have been compared
 * since; the load on the page stays the same however often it is asked.
 */
function compareLater(): void {
  if (touchable.size === 0) return;
  left = touchable.size;
  queueSlice();
}

function queueSlice(): void {
  if (sliceQueued) return;
  sliceQueued = true;
  const timer: unknown = (startTimer ?? globalThis.setTimeout)(compareSlice, PAUSE);
  // In Node and Bun a waiting timer would keep a program that is done from ending.
  (timer as { unref?: () => void }).unref?.();
}

function compareSlice(): void {
  sliceQueued = false;
  // What a boundary compared meanwhile, because foreign code ran, needs no comparing again.
  if (left <= 0) return;
  const slice: WeakRef<object>[] = [];
  const most = Math.max(SLICE, Math.ceil(touchable.size / SLICES));
  while (slice.length < most && left > 0) {
    round ??= touchable.values();
    const next = round.next();
    if (next.done === true) {
      round = undefined;
      if (touchable.size === 0) left = 0;
      continue;
    }
    slice.push(next.value);
    left--;
  }
  // The last slice also follows what the imports hold: a function's properties are in no snapshot.
  compareAndReport(slice, left <= 0);
  if (left > 0) queueSlice();
}

/**
 * A value crossing between the program and foreign code becomes touchable, and is given back
 * unchanged (`compiler/src/features/handlers/foreign-crossings.ts`). Nothing here runs code the
 * program would not: the walk reads property descriptors, never a getter, and a promise is not
 * followed (a `then` attached to it would mark its rejection handled). What a promise resolves
 * to crosses where the program takes it: an `await`, a `then` callback's parameter.
 */
export function touchedByForeign<T>(value: T): T {
  makeTouchable(value);
  return value;
}

/**
 * A value the compiler knows came from foreign code: a package function's result, a member read of
 * something a package made, what a promise of its resolved to. That code ran to give it, or may
 * have (a getter), so the next boundary compares everything it can touch.
 */
export function fromForeign<T>(value: T): T {
  makeTouchable(value, true);
  noteForeignRun();
  return value;
}

/**
 * Register only the own data values of a temporary literal container (`{ a: x }`, `[x]`)
 * that no variable in the program holds, without adding the discarded container itself to `touchable`.
 */
function makeValuesTouchable(container: unknown): void {
  if (!isObject(container)) return;
  if (arrayIsArray(container)) {
    for (let index = 0; index < container.length; index++) makeTouchable(container[index]);
    return;
  }
  for (const key of Reflect.ownKeys(container)) {
    const descriptor = Object.getOwnPropertyDescriptor(container, key);
    if (descriptor !== undefined && 'value' in descriptor) makeTouchable(descriptor.value);
  }
}

export function touchedValues<T>(value: T): T {
  makeValuesTouchable(value);
  return value;
}

/**
 * The language's own `Reflect.apply` and `Reflect.construct`, kept when this module loads: a call
 * the runtime makes for the program uses these, never what `Reflect` holds by then, which the
 * program's own arguments may have replaced (a seventh review, 2026-12-05).
 */
const intrinsicApply = Reflect.apply;
const intrinsicConstruct = Reflect.construct;

/** What a call found to call, and what it calls it on: `methodOf`, or `calleeOf` for no receiver. */
interface FoundCallee {
  readonly receiver: unknown;
  readonly method: unknown;
  /** The compiler knows the callee is foreign code, or that the call runs some (`callHanded`). */
  readonly foreign: boolean;
}

/** The callee of a call that names no receiver (`f(…)`, `getHandler()(…)`): called on `undefined`. */
export function calleeOf(method: unknown, foreign = false): FoundCallee {
  return { receiver: undefined, method, foreign };
}

/**
 * Whether a call runs foreign code: the compiler knows (`calleeOf`, `methodOf`), or what is called,
 * or what it is called on, came from foreign code. A callee the compiler could not trace is
 * otherwise the program's own function, the framework's or the language's.
 */
function runsForeignCode(found: FoundCallee): boolean {
  return found.foreign
    || isObject(found.method) && madeByForeign.has(found.method)
    || isObject(found.receiver) && madeByForeign.has(found.receiver);
}

/** Remember that foreign code was handed a function, on its own or in an options object. */
function noteHandedFunctions(args: readonly unknown[]): void {
  if (foreignHoldsFunction) return;
  foreignHoldsFunction = args.some((arg) => {
    if (!isObject(arg) || proxyTargets.has(arg)) return false;
    if (typeof arg === 'function') return true;
    return Reflect.ownKeys(arg).some((key) => typeof ownField(arg, key)?.value === 'function');
  });
}

/** Starts the observation of a call, given what the call is made on (`mutations.ts`). */
type StartObservation = (receiver: unknown) => Observation;

/**
 * Register what a call hands to foreign code, then make the call (`foreign-crossings.ts`). The
 * program's code has already found the callee, in its order, and evaluated every argument into
 * `args` (a spread iterated there, as a call's spread iterates it). Registering reads what it
 * registers, and reading a proxy foreign code made runs its traps, so it happens here, once,
 * after all of that and right before the call: never between two arguments or two steps of a
 * spread. `handed` is the arguments to register by position (`true`: every one, where a spread
 * makes positions unknown); `receiver` says whether the receiver is handed too. An observation of
 * the call (`observeMutation`) starts here as well, for the same reason, and finishes with its
 * result, innermost first.
 *
 * Whether foreign code runs is decided here (`runsForeignCode`). Where it does not, what the call
 * hands is still registered (the program's function may pass it on where the compiler cannot
 * see), but nothing is compared for it.
 */
export function callHanded(
  found: FoundCallee, args: unknown[], handed: readonly number[] | true, receiver: boolean | number, ...observing: StartObservation[]
): unknown {
  // The language's own `Map`/`Set` method on a collection foreign code cannot reach, or a read of
  // the page that runs no script: no foreign code runs, so the call is observed as a plain one.
  const plain = programCollectionCall(found);
  const foreign = !plain && runsForeignCode(found);
  const observations = startHandedObservations(
    observing, found.receiver, args, receiver !== false, plain ? 'plain' : foreign ? 'foreign' : 'untraced',
  );
  const call = () => finishObservations(observations, intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, args));
  if (plain) return call();
  if (receiver === true) makeTouchable(found.receiver);
  else if (receiver === 2) makeValuesTouchable(found.receiver);
  registerArguments(args, handed);
  return foreign ? runForeign(args, call) : call();
}

/**
 * Make a call of foreign code. It is noted before, should the call throw, and again after: a
 * callback it called into the program was a boundary, which compared what had changed by then.
 */
function runForeign(args: readonly unknown[], call: () => unknown): unknown {
  aboutToRunForeign(args);
  const result = call();
  foreignGave(result);
  return result;
}

/** What a call of foreign code gave is that code's, which ran, and so a check is due. */
function foreignGave(result: unknown): void {
  makeTouchable(result, true);
  noteForeignRun();
  checkDue = true;
}

/**
 * The language's own methods of `Map`, `Set`, `WeakMap` and `WeakSet`, kept when this module loads.
 * Called on such a collection, they run no code but their own and keep what they store: a call the
 * compiler cannot type (`sites.set(key, value)`, `listeners.add(fn)`) is not foreign code then.
 */
const collectionMethods = new Set<unknown>([
  Map.prototype.set, Map.prototype.get, Map.prototype.has, Map.prototype.delete, Map.prototype.clear,
  Set.prototype.add, Set.prototype.has, Set.prototype.delete, Set.prototype.clear,
  WeakMap.prototype.set, WeakMap.prototype.get, WeakMap.prototype.has, WeakMap.prototype.delete,
  WeakSet.prototype.add, WeakSet.prototype.has, WeakSet.prototype.delete,
]);

/**
 * A call that needs none of what handing to foreign code does: the language's own collection
 * method, found on a collection that is not touchable (nothing foreign keeps it, so what it
 * stores stays the program's) and not a proxy the program made (whose traps the program wrote,
 * and which the method would reject anyway). Treated as foreign code, each such call compared
 * every touchable object first and registered what it stored: the devtools' recorder, putting a
 * few thousand notes into a `Map` on a documentation page with a package import, took 13 seconds
 * to start (2026-12-06).
 */
function programCollectionCall(found: FoundCallee): boolean {
  const target = found.receiver;
  if (!isObject(target)) return false;
  if (collectionMethods.has(found.method)) return !baselines.has(target) && !proxyTargets.has(target);
  return hostObject(target) && scriptFreeHostReads().has(found.method);
}

/**
 * The page's own methods that read the page and run no script (no event, no element reaction, no
 * observer), called on the page's own object (a node, or the global object for
 * `getComputedStyle`): what they give back is new, or the page's. Treated as foreign code, each
 * `getBoundingClientRect` compared every touchable object first, and the devtools' recorder,
 * measuring every part of a documentation page, took seconds (2026-12-06). Read from the global
 * object each time it changes, since a test can install a document after this module loads.
 */
function scriptFreeHostReads(): ReadonlySet<unknown> {
  const realm = globalThis as unknown as {
    Element?: { prototype: Record<string, unknown> };
    Node?: { prototype: Record<string, unknown> };
    getComputedStyle?: unknown;
  };
  if (hostReads !== undefined && hostReadsElement === realm.Element) return hostReads;
  const element = realm.Element?.prototype;
  const node = realm.Node?.prototype;
  hostReadsElement = realm.Element;
  hostReads = new Set<unknown>([
    element?.getBoundingClientRect, element?.getClientRects, element?.getAttribute, element?.getAttributeNames,
    element?.hasAttribute, element?.matches, element?.closest, element?.querySelector, element?.querySelectorAll,
    node?.contains, node?.compareDocumentPosition, node?.getRootNode, realm.getComputedStyle,
  ].filter((method) => typeof method === 'function'));
  return hostReads;
}
let hostReads: ReadonlySet<unknown> | undefined;
let hostReadsElement: unknown;

/**
 * What `callHanded` found a call to be, while it starts the call's observations
 * (`observeMutation`): foreign code's; a callee nobody could trace, which did not come from foreign
 * code; or a plain one of the language or the page. A call the runtime does not make is untraced:
 * where the compiler knows it runs foreign code, it says so there (`handedArguments`, `fromForeign`).
 */
type ObservedCall = 'foreign' | 'untraced' | 'plain';
let observed: ObservedCall = 'untraced';

/** `new` with what the program found and evaluated, as `callHanded` calls. */
export function constructHanded(
  constructor: unknown, args: unknown[], handed: readonly number[] | true, ...observing: StartObservation[]
): unknown {
  const observations = startHandedObservations(observing, undefined, args, false, 'foreign');
  registerArguments(args, handed);
  return runForeign(args, () => finishObservations(observations, intrinsicConstruct(constructor as new (...args: unknown[]) => unknown, args)));
}

/**
 * A tagged template handed to foreign code: `templateOf` gives the strings and the parts, all
 * evaluated, and the parts are registered before the tag is called with them.
 */
export function tagHanded(found: FoundCallee, template: unknown[], receiver: boolean): unknown {
  if (receiver) makeTouchable(found.receiver);
  for (let index = 1; index < template.length; index++) makeTouchable(template[index]);
  return runForeign(template, () => intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, template));
}

/** A tag that gives its strings and its parts as they are: the template a handed tag receives. */
export function templateOf(strings: TemplateStringsArray, ...parts: unknown[]): unknown[] {
  const template: unknown[] = [strings];
  for (let index = 0; index < parts.length; index++) template[index + 1] = parts[index];
  return template;
}

/**
 * The arguments of a call the program still makes itself (in an optional chain, which may skip it,
 * or through `super`), handed to foreign code: evaluated into `args`, in order, registered here
 * once all are, then given back for the call to spread. The spread reads only this module's own
 * iterator, so it runs no code of the program's. `foreign`: the compiler knows the call runs
 * foreign code.
 */
export function handedArguments(args: unknown[], handed: readonly number[] | true, foreign = false): Iterable<unknown> {
  registerArguments(args, handed);
  if (foreign) aboutToRunForeign(args);
  return valuesOf(args);
}

function aboutToRunForeign(args: readonly unknown[]): void {
  noteHandedFunctions(args);
  noteForeignRun();
}

const iteratorKey: typeof Symbol.iterator = Symbol.iterator;

function valuesOf(values: readonly unknown[]): Iterable<unknown> {
  let index = 0;
  const iterator = {
    next(): IteratorResult<unknown> {
      return index < values.length ? { done: false, value: values[index++] } : { done: true, value: undefined };
    },
  };
  return { [iteratorKey]: () => iterator } as Iterable<unknown>;
}

function startObservations(observing: readonly StartObservation[], receiver: unknown): Observation[] {
  const observations: Observation[] = [];
  for (let index = 0; index < observing.length; index++) observations[index] = observing[index]!(receiver);
  return observations;
}

/** An optional call's observations (`observeOptional`): `args` starts them, `finish` ends them. */
interface OptionalObservation {
  args(args: unknown[], handed: readonly number[] | true): Iterable<unknown>;
  finish(result: unknown): unknown;
}

/**
 * The observations of a foreign call the program makes itself because its chain may skip it:
 * `o.finish(sdk?.log(...o.args([rows[5].id], [0])))`. They start where `callHanded` starts them:
 * after the arguments are evaluated, right before the call, knowing exactly what it hands. Only for
 * a call whose receiver needs no registering, since nothing here sees it (`foreign-crossings.ts`,
 * `optionalCall`).
 *
 * A chain that stopped evaluated no argument and made no call. Looking for the method may still
 * have run foreign code (a getter), so the observations are made then, as of nothing handed.
 *
 * `known`: the program names the callee as foreign code, so where its call is made, that ran.
 */
export function observeOptional(known: boolean, ...observing: StartObservation[]): OptionalObservation {
  const call = known ? 'foreign' : 'untraced';
  let observations: Observation[] | null = null;
  return {
    args(args, handed) {
      observations = startHandedObservations(observing, undefined, args, false, call);
      return handedArguments(args, handed, known);
    },
    finish(result) {
      const value = finishObservations(observations ?? startHandedObservations(observing, undefined, [], false, call), result);
      if (known) foreignGave(value);
      return value;
    },
  };
}

/**
 * What `callHanded`, `constructHanded` and `observeOptional` tell the observations they start. They
 * register the exact values handed, so an observation must not register what its reads name:
 * `log(rows[5].id)` hands a number, and registering `rows` made every later boundary compare the
 * whole list. `'primitives'`: nothing handed can be edited either, so only reads of foreign values
 * need a snapshot.
 */
let handing: 'values' | 'primitives' | null = null;

function startHandedObservations(
  observing: readonly StartObservation[], receiver: unknown, args: readonly unknown[], handsReceiver: boolean, call: ObservedCall,
): Observation[] {
  // An observation's read can run a getter, whose own foreign call sets these again.
  const outer = { handing, observed };
  handing = handsReceiver || args.some(isObject) ? 'values' : 'primitives';
  observed = call;
  try {
    return startObservations(observing, receiver);
  } finally {
    ({ handing, observed } = outer);
  }
}

function finishObservations(observations: readonly Observation[], result: unknown): unknown {
  let value = result;
  for (let index = observations.length - 1; index >= 0; index--) value = observations[index]!.finish(value);
  return value;
}

function registerArguments(args: readonly unknown[], handed: readonly number[] | true): void {
  if (handed === true) {
    for (let index = 0; index < args.length; index++) makeTouchable(args[index]);
  } else {
    for (let index = 0; index < handed.length; index++) {
      const slot = handed[index]!;
      if (slot < 0) makeValuesTouchable(args[-1 - slot]);
      else makeTouchable(args[slot]);
    }
  }
}

/**
 * Proxies the program made, and their targets (`constructedProxy`, `calledRevocable`). A walk never inspects such a proxy,
 * which would run its traps: it registers the target. That is enough: what foreign code does
 * through the proxy either reaches the target (a trap the handler does not define), where a check
 * finds it, or runs a trap the program wrote, which reports its own edits as compiled code does.
 * A proxy foreign code made is inspected like any object, so its traps run, as reading it must.
 */
const proxyTargets = new WeakMap<object, object>();

const NativeProxy = Proxy;
const nativeRevocable = Proxy.revocable;

/**
 * `new Proxy(target, handler)` in the program, given the `Proxy` its code found, before its
 * arguments, as `new` finds it. Constructed exactly so; when that is the language's own `Proxy`,
 * the target is remembered (`proxyTargets`).
 */
export function constructedProxy(constructor: unknown, ...args: unknown[]): unknown {
  const made = intrinsicConstruct(constructor as new (...args: unknown[]) => unknown, args) as object;
  if (constructor === NativeProxy) proxyTargets.set(made, args[0] as object);
  return made;
}

/**
 * The method a call names, read where the call reads it: before its arguments. `revocable` of
 * `Proxy.revocable(…)` (`calledRevocable`).
 */
export function methodOf(receiver: unknown, key: PropertyKey, foreign = false): FoundCallee {
  return { receiver, method: (receiver as Record<PropertyKey, unknown>)[key], foreign };
}

/**
 * `Proxy.revocable(target, handler)` in the program: the method found before the arguments,
 * called on what it was read from. When that is the language's own, the target is remembered.
 */
export function calledRevocable(found: FoundCallee, ...args: unknown[]): unknown {
  const made = intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, args);
  if (found.method === nativeRevocable) proxyTargets.set((made as { proxy: object }).proxy, args[0] as object);
  return made;
}

/**
 * `value`, after what `more` reads became touchable: names a destructuring, a loop or a `catch`
 * just bound to what foreign code gave.
 */
export function touchedAfter<T>(value: T, ...more: unknown[]): T {
  for (const each of more) makeTouchable(each, true);
  noteForeignRun();
  return value;
}

/**
 * What a global holds, read without running any code: an own data property of the global object,
 * or else a script's top-level `let` or `const` read through `lexical`. A getter is not called,
 * so watching a global changes nothing about when its code runs.
 */
export function globalData(name: string, lexical?: () => unknown): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  if (descriptor !== undefined) return 'value' in descriptor ? descriptor.value : undefined;
  return lexical?.();
}

/**
 * The owners of views that read a value foreign code made (`watchShown`). Such a view reads
 * state no snapshot sees, in a closure or a private field: it reads it again on each update of
 * its owner, and after a call that may have changed that state, every such owner updates
 * (`noteShownChange`). A derivation does not: it computes again only when something it read
 * visibly changed.
 */
const shownOwners = new Set<() => void>();

/** Update `mark`'s owner after each call that may change a foreign value's hidden state. */
export function watchShown(mark: () => void): () => void {
  shownOwners.add(mark);
  return () => {
    shownOwners.delete(mark);
  };
}

/** A call may have changed state a foreign value hides: owners of views of such values update. */
export function noteShownChange(): void {
  for (const mark of [...shownOwners]) mark();
}

/**
 * The items at `indexes`. Apart from `observeMutation`, whose closures outlive the call: a callback
 * there naming `reads` would keep every read alive with them (`retention.test.ts`).
 */
function pick<T>(items: readonly T[], indexes: readonly number[] = []): readonly T[] {
  return indexes.map((index) => items[index]!);
}

/**
 * What foreign code an observed call may run (`observeMutation`'s `foreign`): 2, the callee is
 * foreign code, handed what the call names and returning what it made (`touchedByForeign`).
 */
export type ForeignCode = 2;
const HANDED: ForeignCode = 2;

/**
 * A read's data changed exactly when one of the objects it reached changed
 * shallowly, or the read now gives another value. So one shallow snapshot per
 * reached object answers both questions: which reads to notify, and which
 * objects other roots may share.
 *
 * `packageReads` lists the reads holding a value foreign code made
 * (`compiler/src/features/handlers/foreign-values.ts`). Such a value can
 * keep its state in a closure or a private field, where no snapshot sees it:
 * `store.setState(…)` on a zustand store changes nothing the store object
 * shows. So when the call ends the views that read such values read them again
 * (`noteShownChange`), whatever the snapshot says. The value is not reported as
 * changed: a derivation computes again only when what it read visibly changed,
 * as JavaScript's setup code would not run again at all. Not while a computation
 * runs: a render or an effect calling `store.getState()` would wake every view of
 * the store, and two of them would keep waking each other.
 *
 * `foreign` says the callee is foreign code (`ForeignCode`): what the call names becomes
 * touchable before it runs, unless the runtime starts the observation and registers exactly what
 * the call hands (`callHanded`, `handing`), and what it returns after (`touchedByForeign`). Where
 * the runtime knows that it is, the touchable data that crossed most recently is compared first, so
 * a child the program stored into it since the last check is touchable before foreign code can keep it.
 */
export function observeMutation(
  reads: readonly (() => unknown)[],
  notify: readonly (() => void)[],
  packageReads?: readonly number[],
  foreign?: ForeignCode,
): { finish<T>(result: T): T } {
  const atFirst = packageReads === undefined && foreign === undefined ? reads.map((read) => read()) : undefined;
  // Handed only numbers, texts and handles, as each call that draws on a `<canvas>` is (`pen.fillRect(x, y, 20, 20)`), it
  // can change nothing its caller sees but which value a read gives. An app makes thousands of these in one go, so they
  // have no snapshot, and none of what keeps one until it is compared.
  if (atFirst?.every(holdsNoData) === true) {
    return opened(new CompiledCall(reads, notify, mutationStore(), atFirst, false));
  }
  let hidden = packageReads !== undefined && !tracking() ? packageReads : undefined;
  // All taken before any read below runs: a read can make a foreign call of its own.
  const handed = foreign === HANDED && observed !== 'plain';
  const runsForeign = handed && observed === 'foreign';
  const registered = handing !== null;
  // Handed only primitives, foreign code can edit only what it was handed before, which the
  // registry holds: comparing that answers for the call, whatever its reads name and however large
  // (`checkRegistry`). A read holding a foreign value is still read (`lib` in
  // `lib.log(rows[5].id)`): it may hold more than was registered. Not where the registry cannot be
  // compared (`checkTouchable`).
  const mayUseRegistry = handed && handing === 'primitives' && !tracking() && !isBuilding();
  // Where foreign code runs and the registry is large, what the reads reach may be far less
  // (`format(row.date)`): then that is compared, unless it turns out to be more than the registry.
  let byRegistry = mayUseRegistry && (!runsForeign || touchable.size <= SLICE);
  let most = mayUseRegistry && !byRegistry ? touchable.size : Infinity;
  if (runsForeign && !comparing && !tracking() && !isBuilding()) compareAndReport(recent, false);
  // Foreign code may run now, so this stretch of the app's code still ends with a check: the
  // listener's end, or the recovery this observation queues (after an `await`, nothing else would).
  if (handed) checkDue = true;
  let activeReads = byRegistry ? pick(reads, packageReads) : reads;
  let notifications = byRegistry ? pick(notify, packageReads) : notify;
  let values: unknown[] = [];
  let reached: Set<object>[] = [];
  const objects = new Map<object, unknown[]>();
  function observe(now = activeReads.map((read) => read())): void {
    values = now;
    if (handed && !registered) for (const value of values) makeTouchable(value);
    reached = values.map((value) => {
      const found = new Set<object>();
      reachable(value, (object) => {
        found.add(object);
        if (objects.size > most) return false;
        if (!objects.has(object)) objects.set(object, snapshot(object));
        return true;
      });
      return found;
    });
  }
  observe(atFirst);
  if (objects.size > most) {
    byRegistry = true;
    most = Infinity;
    activeReads = pick(reads, packageReads);
    notifications = pick(notify, packageReads);
    objects.clear();
    observe();
  } else {
    most = Infinity;
  }

  const state = mutationStore();
  const pending = state.pending;
  let complete = false;
  // While an async call awaits, other code runs and makes its own edits. Those are not the
  // call's: an object another edit already reported since the last check is skipped (its
  // readers are already re-reading it), and a read that now gives another value is skipped
  // too, since the call cannot rebind its caller's variables and compiled code reports its
  // own assignments.
  let awaiting = false;
  let checkedAt = 0;
  function reportedElsewhere(object: object): boolean {
    return awaiting && timed && (editedAt.get(object) ?? 0) > checkedAt;
  }
  const observation: Observation & { check(final: boolean): void; settle(): void } = {
    finish(result) {
      if (complete) return result;
      // What foreign code returns, or a promise it returned resolves to, it may still change.
      if (handed) touchedByForeign(result);
      if (isPromiseLike(result)) {
        // An async call returns at its first `await`, before the edits that follow it.
        // Report what changed so far, and stay pending: each resume after an `await`
        // recovers pending observations, and the call's end is the final check.
        // The end is watched on a side chain and the caller gets the call's own promise:
        // whoever awaits it still receives its failure, and a call its creator keeps quiet
        // (a cancelled server action, `data/src/transparent-actions.ts`) stays quiet.
        this.check(false);
        awaiting = true;
        checkedAt = clock;
        const settle = () => {
          // The rest of a foreign call ran meanwhile: whoever awaits it finds a check due.
          if (runsForeign) noteForeignRun();
          this.settle();
        };
        result.then(settle, settle);
        return result;
      }
      this.settle();
      return result;
    },
    settle() {
      if (complete) return;
      this.check(true);
      complete = true;
      pending.delete(reference);
      state.unrecovered.delete(reference);
      // A caller may retain this completed handle, and many calls can finish
      // before the task yields. Neither case should retain observed data or
      // the callbacks that close over it until deferred recovery runs.
      activeReads = [];
      notifications = [];
      values = [];
      reached = [];
      objects.clear();
    },
    recover() {
      this.check(false);
    },
    check(final) {
      if (complete) return;
      const changed = new Set<object>();
      for (const [object, prior] of objects) {
        if (unchanged(object, prior)) continue;
        const after = snapshot(object);
        if (!reportedElsewhere(object)) {
          changed.add(object);
          // Reported here, as the program's edit: the next check of touchable objects must not
          // report it again as foreign code's. Reported again from outside the computation that
          // made it, it woke that computation, whose next run edited it again: an effect adding
          // a new listener to a module's `Set` re-ran forever (found by the devtools, 2026-12-06).
          const baseline = baselines.get(object);
          if (baseline !== undefined) baseline.contents = after;
        }
        objects.set(object, after);
      }
      // Stamp before notifying: a notified owner can update synchronously.
      for (const object of changed) stamp(object);
      let moved = false;
      activeReads.forEach((read, index) => {
        const value = read();
        const replaced = !Object.is(value, values[index]);
        moved ||= replaced;
        if ((replaced && !awaiting) || reachesAny(reached[index]!, changed)) notifications[index]!();
      });
      // A foreign value's closure may have changed where no snapshot looks: what a view shows by
      // reading it again may differ, while the value itself did not (`noteShownChange`).
      if (hidden !== undefined && hidden.length > 0) {
        noteShownChange();
        // `read(box)`: the program's own function, given a value whose getters are foreign code.
        noteForeignRun();
      }
      // Once: a recovery after a throw stands for the end of the call.
      hidden = undefined;
      // The next check of an awaiting call skips only edits reported after this one.
      if (awaiting) checkedAt = clock;
      // A later recovery compares with what each read reaches now.
      if (!final && (moved || changed.size > 0)) observe();
      notifyAliases({ one: null, many: changed }, { kind: 'unknown' });
      // After the reads: what they reported is current in the registry by now, so not again.
      if (byRegistry) checkRegistry(runsForeign);
    },
  };
  const reference = new WeakRef(observation);
  pending.set(reference, state.opened++);
  // An exception can abandon the native call before finish. Keep its observer
  // alive until its first recovery, even if GC runs before that boundary. An
  // awaiting call keeps its own handle alive after recovery through native JS.
  state.unrecovered.set(reference, observation);
  // A call that throws cannot execute finish. Preserve completed edits at the
  // next boundary; authored catches perform the same recovery synchronously.
  scheduleRecovery();
  return observation;
}

/** A call that can change nothing its caller sees. */
const UNOBSERVED = { finish: <T>(result: T): T => result };
function noOwnReaders(): void {}

/**
 * `observeMutation` for a call that is handed only names nobody has a clock for, and which keep their value until it
 * ends. If they are numbers, texts and handles, there is nothing to observe: `pen.fillRect(x, y, 20, 20)`.
 */
export function observeAliases(values: readonly unknown[]): { finish<T>(result: T): T } {
  for (let index = 0; index < values.length; index++) {
    if (!holdsNoData(values[index])) {
      return observeMutation(values.map((value) => () => value), values.map(() => noOwnReaders));
    }
  }
  return UNOBSERVED;
}

/**
 * `receiver.push(...args)` and the other methods the compiler knows edit only
 * their receiver (`compiler/src/optimize/method-facts.ts`). The native call
 * runs, then the receiver is reported.
 *
 * An edit that changes nothing (`[].pop()`, `push()` with no items, sorting a
 * sorted array) re-runs nothing. Those methods change an array exactly when they
 * change its length, or are compared with a copy, which their own O(n) work
 * already costs. A receiver that is not an array has its own method, so it is
 * always reported.
 */
export function editArray(receiver: any, method: string, args: unknown[], notify: () => void): unknown {
  const array = arrayIsArray(receiver);
  const resizes = method === 'push' || method === 'pop' || method === 'shift' || method === 'unshift';
  const length = array ? receiver.length : 0;
  const before: unknown[] | null = array && !resizes ? receiver.slice() : null;

  let result: unknown;
  editTouchable(receiver, args, () => {
    result = receiver[method](...args);
  });

  if (array && (before === null ? receiver.length === length : !arrayChanged(before, receiver))) return result;

  stamp(receiver);
  notify();

  // Only these arguments become the receiver's data: never a comparator or an index.
  const from = method === 'splice' ? 2 : method === 'sort' ? 1 : 0;
  // A push appends after the old length and an unshift prepends: their items' slots are known.
  const at = !array ? undefined : method === 'push' ? length : method === 'unshift' ? 0 : undefined;
  notifyAliases({ one: receiver, many: null }, { kind: 'receiver', added: args, from, to: args.length, at }, notify);
  return result;
}

function arrayChanged(before: readonly unknown[], after: readonly unknown[]): boolean {
  if (before.length !== after.length) return true;
  for (let index = 0; index < before.length; index++) {
    if (!Object.is(before[index], after[index])) return true;
  }
  return false;
}

/**
 * ToPropertyKey: strings and symbols are keys already, and a number converts
 * by ToString, which `String` performs without running authored code. Any
 * other value can run `toString`/`valueOf`/`Symbol.toPrimitive`, so it goes
 * through a computed property name, which converts exactly once.
 */
function propertyKey(key: unknown): PropertyKey {
  if (typeof key === 'string' || typeof key === 'symbol') return key;
  if (typeof key === 'number') return String(key);
  return Reflect.ownKeys({ [key as PropertyKey]: 0 })[0]!;
}

/** One place in an object that a program stores in. A class, as an app makes one for each store (`pen.fillStyle = color`). */
class MutationTarget {
  private readonly property: PropertyKey;

  constructor(private readonly object: any, key: unknown, private readonly notify: () => void) {
    // Computed property names perform ToPropertyKey before evaluating the RHS.
    this.property = propertyKey(key);
  }

  get value(): any {
    noteForeignAccessor(this.object, this.property);
    return this.object[this.property];
  }

  set value(value: unknown) {
    const { object, property, notify } = this;
    noteForeignAccessor(object, property);
    if (isObject(object) && (isRefNode(object) || isHandle(object))) {
      this.storeInHandle(value);
      return;
    }
    const edit = storeEdit(object, property, value);
    // A store of what the field already holds changes nothing, and re-runs nothing.
    const own = ownField(object, property);
    const same = own !== undefined && 'value' in own && Object.is(own.value, value);
    editTouchable(object, [value], () => {
      object[property] = value;
    });
    if (same) return;
    stamp(object, storedKey(edit));
    notify();
    notifyAliases({ one: object, many: null }, edit, notify);
  }

  /**
   * Nothing is found through a handle (`reachable`): no other root has this one, foreign code is not watched for it, and
   * what it holds is no data. A program that draws stores in one for each thing it draws (`pen.fillStyle = color`).
   */
  private storeInHandle(value: unknown): void {
    const { object, property } = this;
    const own = ownField(object, property);
    const same = own !== undefined && 'value' in own && Object.is(own.value, value);
    object[property] = value;
    if (!same && !isRefNode(object)) {
      stamp(object);
      this.notify();
    }
  }
}

export function mutationTarget(object: any, key: any, notify: () => void): { value: any } {
  return new MutationTarget(object, key, notify);
}

/**
 * `store.state = next`, where the compiler proved that the object `store` holds is reachable
 * only through `store`. This covers a literal in `compiler/src/optimize/owned-objects.ts`
 * and a private receiver in `compiler/src/features/handlers/store-methods.ts`.
 * No other root can hold it, so the edit
 * looks up no other root to walk; roots already indexed as holding it still record it.
 */
export function ownedTarget(object: any, key: any, notify: () => void, privateReceiver = false) {
  const property = propertyKey(key);
  return {
    get value() { return object[property]; },
    set value(value: unknown) {
      const edit = storeEdit(object, property, value);
      const own = ownField(object, property);
      const same = own !== undefined && 'value' in own && Object.is(own.value, value);
      object[property] = value;
      if (same) return;
      // A proven private receiver cannot itself occur in a prop, row or
      // dependency value. Its binding version reports the replacement. Its
      // fields can escape, so keep reachability current for later alias edits.
      if (privateReceiver) advanceWriteEpoch();
      else stamp(object, storedKey(edit));
      notify();
      notifyAliases({ one: object, many: null }, edit, notify, true);
    },
  };
}

/**
 * Computing a plain object literal again. The object stays, with its edits, and only the
 * fields whose own inputs changed are stored (`keys`; a field that did not is `false`).
 * With no object yet to keep, because the value was waiting for a source, or if it is
 * waiting now, the new value replaces it.
 */
export function mergeFields(
  current: any, next: any, keys: readonly (string | false)[], notify: () => void,
): unknown {
  if (!isPlainObject(current) || !isPlainObject(next)) {
    notify();
    return next;
  }
  for (const key of keys) {
    if (key !== false) mutationTarget(current, key, notify).value = next[key];
  }
  return current;
}

/**
 * Whether `mergeFields` has an object to keep. One that waited for a source has not been made, so
 * the fields that are computed once are computed with it: `{ user, at: 1 }` lost `at` before
 * 2026-12-27 when `user` loaded.
 */
export function hasFields(current: unknown): boolean {
  return isPlainObject(current);
}

function isPlainObject(value: unknown): boolean {
  if (!isObject(value)) return false;
  try {
    return Object.getPrototypeOf(value) === Object.prototype;
  } catch {
    return false;
  }
}

export function deleteMutation(object: any, key: any, notify: () => void): boolean {
  const had = ownField(object, key) !== undefined;
  let result = false;
  editTouchable(object, [], () => {
    result = delete object[key];
  });
  if (!had) return result;
  stamp(object);
  notify();
  notifyAliases({ one: object, many: null }, { kind: 'store', added: undefined, removed: true }, notify);
  return result;
}

/** Private and super references stay lexically inside their declaring class. */
export function receiverMutationTarget(read: () => any, write: (value: any) => void, object: object) {
  return {
    get value() { return read(); },
    set value(value: unknown) {
      editTouchable(object, [value], () => write(value));
      stamp(object);
      // Reading the old value could run a private or inherited getter.
      notifyAliases({ one: object, many: null }, { kind: 'store', added: value, removed: true });
    },
  };
}

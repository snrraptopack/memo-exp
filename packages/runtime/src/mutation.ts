/** Native member targets and observation for opaque calls. */
import {
  getActiveApplicationRuntime,
  known as active,
  onRuntimeCreated,
  onRuntimeDisposed,
  runInApplicationRuntime,
  type ApplicationRuntime,
} from './kernel';
import { advanceWriteEpoch } from './write-epoch';
import {
  clock,
  editedAfter,
  editedSince,
  isObject,
  mutatedSince,
  mutationTime,
  mutationTimeOf,
  ownFields,
  reuseRow,
  rowNeedsEvaluation,
  sameFields,
  stamp,
  type Fields,
} from './mutation-clock';
import {
  checkMutationRoots,
  checkSharedMutationRoots,
  checkUnreportedWrites,
  detach,
  ENTRY,
  noteMountedRoots,
  reaches,
  readRoot,
  registerSharedMutationRoots,
  sharedIndex,
  watchMutationRoots,
  watchSharedRoots,
  type LinkKey,
  type Reach,
  type Root,
  type RootIndex,
  type RootStore,
  type Slot,
} from './mutation-roots';
import { followLibraryObjects, type LibraryObjects } from './library-objects';
import { recoveryHooks } from './recovery-hooks';
import { isRefNode } from './ref-queue';
import { isHandle } from './handles';
import { isBuilding, isEffectInvocation } from './build-scope';
import { tracking } from './computation';

export { checkMutationRoots, checkSharedMutationRoots, registerSharedMutationRoots, watchMutationRoots, watchSharedRoots };
export { mutatedSince, mutationTime, mutationTimeOf, reuseRow, rowNeedsEvaluation, sameFields, type Fields };

const arrayIsArray = Array.isArray;
const objectProto = Object.prototype;
const arrayProto = Array.prototype;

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
  if (anyUnseen && container !== undefined && library!.isBeyond(container, value)) return;
  try {
    // DOM work through a mounted ref never changes that ref's binding. Its
    // implementation fields (including a DOM shim's symbols) are not state. Nor are any DOM
    // object's or the framework's own handles' (`handles.ts`).
    if (isRefNode(value) || isHandle(value)) return;
    seen.add(value);
    if (visit(value, container, key) === false) return;
    // Numbers and nothing else, often thousands of them.
    if (ArrayBuffer.isView(value)) return;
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
const EXTENSIONS_BEFORE_REBUILD = 16;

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
  if (anyUnseen) library!.show(value);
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
    if (link === undefined || link === null || link.key === null) return false;
    if (link.key === ENTRY) {
      if (!hasEntry(link.container, current)) return false;
      current = link.container;
      continue;
    }
    const field = ownField(link.container, link.key);
    if (field === undefined || !('value' in field) || field.value !== current) return false;
    current = link.container;
  }
  return false;
}

/** Whether a `Map` or a `Set` still holds `object`, as a key or a value. Looks at the entries, and in none of them. */
function hasEntry(collection: object, object: object): boolean {
  try {
    if (collection instanceof Set) return Set.prototype.has.call(collection, object);
    if (Map.prototype.has.call(collection, object)) return true;
    for (const value of Map.prototype.values.call(collection)) {
      if (value === object) return true;
    }
  } catch {
    // A proxy of one that does not answer.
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
  /**
   * The changed objects are all that changed: a library's own (`isFollowed`), or a `Map` or `Set` by a method of the
   * language. So what they hold now is followed, and the rest of the data is as it was. `removed`: they may hold less.
   */
  | { readonly kind: 'exact'; readonly removed: boolean }
  /** An opaque call or a setter: anything below the changed objects may differ. */
  | { readonly kind: 'unknown' };

function reachesAny(objects: { has(object: object): boolean }, changed: ReadonlySet<object>): boolean {
  for (const object of changed) {
    if (objects.has(object)) return true;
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
  if (anyUnseen) showAdded(library!, changed, edit);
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
  if (edit.kind === 'unknown' || edit.kind === 'receiver' && reach.untracked
    || reach.partly !== undefined && (edit.kind === 'exact' || addsObjects(edit))) {
    // Native methods can move a getter's result into an own data element.
    // A descriptor-only reach cannot enumerate those additions in advance.
    // And what is added may lead back to an object of which only some fields are followed.
    reaches.delete(root);
    return;
  }
  // Incremental indexing can encounter the same reflection failures as a full
  // walk. A successful update clears this guard; a throw leaves a full retry.
  slot?.store.unwalked.add(slot);
  if (edit.kind === 'exact') {
    interrupted = false;
    for (const object of changed.many!) {
      if (!reach.objects.has(object)) continue;
      const link = reach.links.get(object);
      extendReach(reach, object, slot, link?.container ?? null, link?.key ?? null);
    }
    if (!interrupted) slot?.store.unwalked.delete(slot);
    if (edit.removed) reach.stale = true;
    return;
  }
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

function addsObjects(edit: Exclude<Edit, { kind: 'unknown' | 'exact' }>): boolean {
  return edit.kind === 'store' ? isObject(edit.added) : edit.added.slice(edit.from, edit.to).some(isObject);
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
/** The same where it is memory (`Float32Array`), of which the fourth entry is a copy. */
const BYTES = 'bytes';

/** Four at a time, and the rest one by one: a drawing's points are thousands. */
function sameBytes(prior: Uint8Array, after: Uint8Array): boolean {
  if (prior.length !== after.length) return false;
  const words = prior.length >> 2;
  const [left, right] = [new Uint32Array(prior.buffer, 0, words), new Uint32Array(after.buffer, 0, words)];
  for (let index = 0; index < words; index++) if (left[index] !== right[index]) return false;
  for (let index = words * 4; index < prior.length; index++) if (prior[index] !== after[index]) return false;
  return true;
}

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
    // A copy at once, in place of a field for each of what can be thousands of numbers (`sameBytes`).
    return [object, proto, BYTES, new Uint8Array(object.buffer, object.byteOffset, object.byteLength).slice()];
  } else if (object instanceof ArrayBuffer) {
    return [object, proto, BYTES, new Uint8Array(object.slice(0))];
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
    /** What the call was handed that foreign code made (`noteGiven`). */
    private readonly given?: readonly unknown[],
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
    if (this.given !== undefined) noteGiven(this.given);
  }

  /** Whether something `value` reaches was edited since the call began. */
  private isEdited(value: unknown): boolean {
    return this.mayEdit && editedSince(value, this.since);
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
 * `given`: what the call receives that foreign code made.
 */
export function observeCompiled(
  reads: readonly (() => unknown)[],
  notify: readonly (() => void)[],
  given?: readonly unknown[],
): { finish<T>(result: T): T } {
  return opened(new CompiledCall(reads, notify, mutationStore(), undefined, true, given));
}

/**
 * A compiled function was given what foreign code made. It reports the edits it makes and the calls it makes, but reading a
 * field of such a value may have run a getter, which nothing in its code shows. So its run is noted, as a call's is
 * (`called`), and the stretch's end compares once, whatever the number of these calls. Until 2027-01-01 each of them
 * compared all that the value reaches, before and after: looking up one entry of a large object, ten times a frame, took
 * 130 ms of each frame.
 */
function noteGiven(given: readonly unknown[]): void {
  if (tracking()) {
    // A view that hands a package's value to a helper would wake itself (`noteShownChange`). What changed of the value is
    // compared as the effect ends.
    given.forEach(noteCrossed);
    return;
  }
  noteForeignRun();
  shownMayDiffer = true;
  askForCheck();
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
recoveryHooks.checkCrossed = checkCrossed;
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
  if (prior[2] === BYTES && after[2] === BYTES) {
    return prior[1] !== after[1] || !sameBytes(prior[3] as Uint8Array, after[3] as Uint8Array);
  }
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

/** What is known of the objects that a library made. Null until compiled code calls one (`useLibrary`). */
let library: LibraryObjects | null = null;
/** Set by the first of a library's objects that nobody goes by. Without one, no walk and no edit asks about them. */
let anyUnseen = false;

/**
 * For each function that compiled code calls where it knows the code that runs to be foreign. Only these name
 * `followLibraryObjects`, so an app that has none of them leaves that file out.
 */
function useLibrary(): void {
  library ??= followLibraryObjects({
    reachable,
    isWatched: (object) => baselines.has(object),
    watch,
    unwatch: (object) => {
      const baseline = baselines.get(object);
      if (baseline !== undefined) forget(baseline.reference);
      baselines.delete(object);
    },
    register,
    makeTouchable: (object) => followTouchable(object),
    madeByForeign,
    targetOf: (proxy) => proxyTargets.get(proxy),
    isHost: hostObject,
    whileComparing,
    hidFirst: () => {
      anyUnseen = true;
      noteMountedRoots(liveRuntimes);
    },
  });
}

/** Where the page goes by what was edited, it goes by what the edit put there. */
function showAdded({ show, showWithin, isShown }: LibraryObjects, changed: Changed, edit: Edit): void {
  if (changed.one === null || edit.kind === 'unknown' || edit.kind === 'exact') {
    for (const object of changed.one === null ? changed.many! : [changed.one]) showWithin(object);
  } else if (isShown(changed.one)) {
    if (edit.kind === 'store') show(edit.added);
    else for (let index = edit.from; index < edit.to; index++) show(edit.added[index]);
  }
}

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

/** The stretch of the app's code that runs ends with a check: at its boundary, or at the recovery queued here where it has none. */
function askForCheck(): void {
  checkDue = true;
  scheduleRecovery();
}

/** A call of code that is not compiled ended: what it hides, in a closure or a private field, may differ (`noteShownChange`). */
let shownMayDiffer = false;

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
 * check, which follows the changed object again (`followTouchable`). So a walk stops at an object
 * already touchable, other than the value it starts at.
 *
 * `foreign`: the value came from foreign code, so what is new in it is that code's
 * (`madeByForeign`), its functions included.
 */
function makeTouchable(value: unknown, foreign = false): void {
  if (!isObject(value)) return;
  // The walk would stop at it. A program that moves a hundred shapes of a scene asks for each of them, at each picture.
  if (anyUnseen && library!.isUnseen(value)) return;
  // What it holds by now is found by the check that compares it.
  const known = baselines.get(value);
  if (known !== undefined) noteRecent(known.reference);
  else followTouchable(value, foreign);
}

/** `makeTouchable` for a value that may be touchable already, and holds something new. */
function followTouchable(value: object, foreign = false): void {
  whileComparing(() => {
    walkTouchable(value, foreign);
    library?.showGoneBy();
  });
}

/** Run what reads touchable data as a check does (`comparing`). */
function whileComparing(run: () => void): void {
  const outer = comparing;
  comparing = true;
  try {
    run();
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
  const instances: object[] = [];
  const visit: Visit = (object, container) => {
    // Before anything else reads it: even `instanceof` runs a proxy's `getPrototypeOf` trap.
    const target = proxyTargets.get(object);
    if (target !== undefined) {
      if (handed.has(object)) handed.add(target);
      reachable(target, visit, seen);
      return false;
    }
    if (object instanceof WeakMap || object instanceof WeakSet || hostObject(object)) return false;
    // Nobody goes by it, so what it holds by now is of no matter either.
    if (library?.isUnseen(object) === true) return false;
    const known = baselines.get(object);
    // Already touchable, it may be the program's own, handed over before.
    if (foreign && known === undefined) madeByForeign.add(object);
    // A library's: made by foreign code, or found new in something it made.
    if (library !== null && (library.isFollowed(object)
      || known === undefined && (foreign || container !== undefined && madeByForeign.has(container)) && library.isInstance(object))) {
      if (known === undefined) register(object);
      else if (handed.has(object)) noteRecent(known.reference);
      if (known === undefined || handed.has(object)) instances.push(object);
      return false;
    }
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
  for (const instance of instances) library!.followInstance(instance);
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

/** From here on foreign code can touch `object`. What it made itself is compared once somebody goes by it. */
function register(object: object): void {
  if (library !== null && madeByForeign.has(object)) library.hide(object);
  else watch(object);
}

function watch(object: object): void {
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
    if (library?.isUnseen(object) === true) for (const value of stored) makeTouchable(value);
    apply();
    return;
  }
  for (const value of stored) makeTouchable(value);
  // `options.onMove = …`, once `options` was handed over.
  if (lookedThrough.has(object)) noteHandedFunctions(stored);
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
  useLibrary();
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
  let arrived = false;
  for (const source of foreignSources) {
    const held = source.read();
    for (let index = 0; index < held.length; index++) {
      const other = !Object.is(held[index], source.held[index]);
      const value = held[index];
      if ((follow || other) && isObject(value) && library?.isUnseen(value) !== true) followTouchable(value, true);
      arrived ||= other;
    }
    source.held = held;
  }
  // The page may go by it already: a view that reads a global was mounted before the script defined it.
  if (arrived) noteMountedRoots(liveRuntimes);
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
  if (shownMayDiffer) {
    shownMayDiffer = false;
    noteShownChange();
  }
  if (touchable.size === 0 && foreignSources.length === 0) return;
  const mayHaveRun = foreignMayHaveRun;
  foreignMayHaveRun = false;
  if (foreignRan || touchable.size <= SLICE) {
    foreignRan = false;
    // Nothing is left for the later slices: this compares it all.
    left = 0;
    crossed.clear();
    compareAndReport(touchable, true);
  } else {
    checkCrossed();
    compareAndReport(mayHaveRun ? new Set([...handedOver, ...recent]) : recent, false);
    compareLater();
  }
}

/** What calls of code that is not compiled were handed, and called on, since the last check. */
let crossed = new Set<object>();

function noteCrossed(value: unknown): void {
  if (isObject(value) && library?.isUnseen(value) !== true) crossed.add(value);
}

/**
 * Report what such calls changed of what crossed to them, before the next boundary. Two of the app's readers are that early,
 * and both only in an effect: a value derived from shared state, computed again as it is read (`shared-writes.ts`, `stale`),
 * and the effect itself, which notes the time as it ends, so that an edit it caused does not run it again. In a listener
 * nothing reads a derived value anew before its end, so there the boundary's check is the only one, however many the calls.
 */
function checkCrossed(): void {
  if (crossed.size === 0 || comparing) return;
  const values = crossed;
  crossed = new Set();
  const references = new Set<WeakRef<object>>();
  const seen = new Set<object>();
  const visit: Visit = (object) => {
    // As in `walkTouchable`: a proxy of the program's own is not looked at, which would run its traps.
    const target = proxyTargets.get(object);
    if (target !== undefined) {
      reachable(target, visit, seen);
      return false;
    }
    const known = baselines.get(object);
    if (known !== undefined) references.add(known.reference);
    // A literal written in the call has no snapshot of its own (`makeValuesTouchable`).
    return known !== undefined || values.has(object);
  };
  whileComparing(() => {
    for (const value of values) reachable(value, visit, seen);
  });
  compareAndReport(references, false);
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
      changed.add(object);
      if (library?.outgrew(object, changed) !== true) baseline.contents = snapshot(object);
    }
    // Noted as recent as well: what changed once is likely to change again.
    for (const object of changed) {
      if (baselines.has(object)) followTouchable(object);
    }
  } finally {
    comparing = false;
  }
  if (changed.size === 0) return;
  for (const object of changed) stamp(object);
  const edit = editOf(changed);
  // Copied: what an application runs when it hears of a change can start or end one.
  for (const runtime of [...liveRuntimes]) {
    runInApplicationRuntime(runtime, () => notifyAliases({ one: null, many: changed }, edit, null, false, [runtime]));
  }
}

/** What foreign code did to these objects: where all are a library's own, nothing else of the data differs. */
function editOf(changed: ReadonlySet<object>): Edit {
  for (const object of changed) {
    if (library?.isFollowed(object) !== true) return { kind: 'unknown' };
  }
  return { kind: 'exact', removed: true };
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
  useLibrary();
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

/** Handed objects that held no function: a program that moves a shape hands its data over at each picture. */
const lookedThrough = new WeakSet<object>();

/** Remember that foreign code was handed a function, on its own or in an options object. */
function noteHandedFunctions(args: readonly unknown[]): void {
  if (foreignHoldsFunction) return;
  foreignHoldsFunction = args.some((arg) => {
    if (typeof arg === 'function') return true;
    // Of thousands of numbers (`Float32Array`), none is a function.
    if (!isObject(arg) || lookedThrough.has(arg) || proxyTargets.has(arg) || ArrayBuffer.isView(arg)) return false;
    lookedThrough.add(arg);
    return Reflect.ownKeys(arg).some((key) => typeof ownField(arg, key)?.value === 'function');
  });
}

/**
 * Register what a call hands to foreign code, then make the call (`foreign-crossings.ts`). The
 * program's code has already found the callee, in its order, and evaluated every argument into
 * `args` (a spread iterated there, as a call's spread iterates it). Registering reads what it
 * registers, and reading a proxy foreign code made runs its traps, so it happens here, once,
 * after all of that and right before the call: never between two arguments or two steps of a
 * spread. `handed` is the arguments to register by position (`true`: every one, where a spread
 * makes positions unknown); `receiver` says whether the receiver is handed too.
 *
 * Whether foreign code runs is decided here (`runsForeignCode`). Where it does not, what the call
 * hands is still registered: the program's function may pass it on where the compiler cannot see,
 * and a method of the language edits what it is called on (`props.rows.sort()`).
 *
 * Nothing is compared around the call. That it ran is noted, and the end of this stretch of the app's code compares once,
 * whatever the number of calls (`checkTouchable`). Until 2026-12-31 all that a call named was compared before and after it:
 * coloring 400 shapes one by one compared everything the program had ever handed over, 400 times.
 */
export function callHanded(
  found: FoundCallee, args: unknown[], handed: readonly number[] | true, receiver: boolean | number,
): unknown {
  if (programCollectionCall(found)) return callCollection(found, args);
  // Whether or not it is handed: the callee may change what it is called on.
  noteCrossed(found.receiver);
  if (receiver === true) makeTouchable(found.receiver);
  else if (receiver === 2) makeValuesTouchable(found.receiver);
  registerArguments(args, handed);
  const foreign = runsForeignCode(found);
  if (foreign) aboutToRunForeign(args);
  return called(intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, args), foreign);
}

/**
 * A call of code that is not compiled gave `result`: a check is due. `foreign`: what it gave is that code's. Its run is noted
 * before the call, should that throw, and here again: a callback that it called into the program was a boundary, which
 * compared what had changed by then.
 */
function called<T>(result: T, foreign: boolean): T {
  if (foreign) {
    useLibrary();
    makeTouchable(result, true);
    noteForeignRun();
  }
  // Not while a view or an effect is computed: a render that calls `store.getState()` would be made again, and call it again.
  // What such a call changed of what it was handed is compared as the effect ends, or at the next boundary (`checkCrossed`).
  if (!tracking()) {
    shownMayDiffer = true;
    askForCheck();
  }
  // The rest of an async call runs later, and nobody may await it. Whoever does gets the call's own promise, with its failure.
  if (isPromiseLike(result)) {
    const settled = () => afterAsync(foreign);
    result.then(settled, settled);
  }
  return result;
}

/** An async call of code that is not compiled ended, having run meanwhile. */
function afterAsync(foreign: boolean): void {
  if (foreign) noteForeignRun();
  shownMayDiffer = true;
  askForCheck();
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
  if (!isObject(target) || madeByForeign.has(target)) return false;
  if (collectionMethods.has(found.method)) return !baselines.has(target) && !proxyTargets.has(target);
  return hostObject(target) && scriptFreeHostReads().has(found.method);
}

/** Make such a call. What it changes is known from the method alone: an entry of that one collection. */
function callCollection({ receiver, method }: FoundCallee, args: readonly unknown[]): unknown {
  const collection = receiver as Map<unknown, unknown>;
  const run = () => intrinsicApply(method as (...args: unknown[]) => unknown, collection, args as unknown[]);
  const read = collectionReads.get(method);
  if (read === undefined) return run();
  const before = read(collection, args[0]);
  const result = run();
  const after = read(collection, args[0]);
  if (before.every((value, index) => Object.is(value, after[index]))) return result;
  // `cache.set(key, compute())` in a render fills a cache, whose entries nobody can list. Reported, it would loop.
  if (isWeak(collection) && isBuilding() && !isEffectInvocation()) return result;
  stamp(collection);
  // An entry more, and none lost: what was followed of the collection is still there.
  const grew = after[0] === true && before[0] === false;
  notifyAliases({ one: null, many: new Set([collection]) }, { kind: 'exact', removed: !grew });
  return result;
}

function isWeak(collection: object): boolean {
  return collection instanceof WeakMap || collection instanceof WeakSet;
}

/** For each method that changes a collection: what tells whether it did, read before and after. */
const collectionReads = new Map<unknown, (collection: Map<unknown, unknown>, key: unknown) => readonly unknown[]>();
for (const [proto, methods] of [
  [Map.prototype, ['set', 'delete']], [Set.prototype, ['add', 'delete']],
  [WeakMap.prototype, ['set', 'delete']], [WeakSet.prototype, ['add', 'delete']],
] as const) {
  const { has, get } = proto as unknown as { has(key: unknown): boolean; get?(key: unknown): unknown };
  for (const method of methods) {
    collectionReads.set((proto as unknown as Record<string, unknown>)[method], (collection, key) => [
      intrinsicApply(has, collection, [key]), get === undefined ? undefined : intrinsicApply(get, collection, [key]),
    ]);
  }
}
for (const proto of [Map.prototype, Set.prototype]) {
  const size = Object.getOwnPropertyDescriptor(proto, 'size')!.get!;
  collectionReads.set(proto.clear, (collection) => [undefined, intrinsicApply(size, collection, [])]);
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

/** `new` with what the program found and evaluated, as `callHanded` calls. */
export function constructHanded(constructor: unknown, args: unknown[], handed: readonly number[] | true): unknown {
  registerArguments(args, handed);
  aboutToRunForeign(args);
  return called(intrinsicConstruct(constructor as new (...args: unknown[]) => unknown, args), true);
}

/**
 * A tagged template handed to foreign code: `templateOf` gives the strings and the parts, all
 * evaluated, and the parts are registered before the tag is called with them.
 */
export function tagHanded(found: FoundCallee, template: unknown[], receiver: boolean): unknown {
  noteCrossed(found.receiver);
  if (receiver) makeTouchable(found.receiver);
  for (let index = 1; index < template.length; index++) handOver(template[index]);
  aboutToRunForeign(template);
  return called(intrinsicApply(found.method as (...args: unknown[]) => unknown, found.receiver, template), true);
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

/**
 * After a call of code that is not compiled, which the program makes itself because its chain may skip it, and which hands its
 * arguments through `handedArguments`: `calledOptional(sdk?.log(...handedArguments([row], [0], true)), true)`. What a chain
 * that stopped gives is noted as well: looking for the method may have run a getter.
 *
 * `known`: the program names the callee as foreign code.
 */
export function calledOptional<T>(result: T, known: boolean): T {
  return called(result, known);
}

/**
 * Around a call that the runtime cannot make and whose arguments it does not see: `super.save(row)`, or one that is skipped
 * by its chain and is made on the program's own object (`box.tick?.()`). `values` are what the call names.
 */
export function aroundHanded(...values: unknown[]): { finish<T>(result: T): T } {
  for (const value of values) handOver(value);
  return {
    finish(result) {
      makeTouchable(result);
      return called(result, false);
    },
  };
}

/** `value` is handed to code that is not compiled. */
function handOver(value: unknown): void {
  makeTouchable(value);
  noteCrossed(value);
}

function registerArguments(args: readonly unknown[], handed: readonly number[] | true): void {
  if (handed === true) {
    for (let index = 0; index < args.length; index++) handOver(args[index]);
  } else {
    for (let index = 0; index < handed.length; index++) {
      const slot = handed[index]!;
      if (slot < 0) {
        // A literal that no variable holds: what it is made of is handed.
        makeValuesTouchable(args[-1 - slot]);
        noteCrossed(args[-1 - slot]);
      } else {
        handOver(args[slot]);
      }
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
  useLibrary();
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
 * A call of code that the compiler cannot see into, where it knows that it is no foreign code: a method of the language or
 * the page, or a function of the program that it could not follow. One of foreign code is `callHanded`.
 *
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
 */
export function observeMutation(
  reads: readonly (() => unknown)[],
  notify: readonly (() => void)[],
  packageReads?: readonly number[],
): { finish<T>(result: T): T } {
  const atFirst = packageReads === undefined ? reads.map((read) => read()) : undefined;
  // Handed only numbers, texts and handles, as each call that draws on a `<canvas>` is (`pen.fillRect(x, y, 20, 20)`), it
  // can change nothing its caller sees but which value a read gives. An app makes thousands of these in one go, so they
  // have no snapshot, and none of what keeps one until it is compared.
  if (atFirst?.every(holdsNoData) === true) {
    return opened(new CompiledCall(reads, notify, mutationStore(), atFirst, false));
  }
  let hidden = packageReads !== undefined && !tracking() ? packageReads : undefined;
  let activeReads = reads;
  let notifications = notify;
  let values: unknown[] = [];
  let reached: Set<object>[] = [];
  const objects = new Map<object, unknown[]>();
  function observe(now = activeReads.map((read) => read())): void {
    values = now;
    reached = values.map((value) => {
      const found = new Set<object>();
      const note = (object: object) => {
        found.add(object);
        if (!objects.has(object)) objects.set(object, snapshot(object));
      };
      // A call in a setup: what it changed of a library's object is asked for, whoever goes by it.
      if (anyUnseen && isObject(value)) library!.near(value).forEach(note);
      else reachable(value, note);
      return found;
    });
  }
  observe(atFirst);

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
    return awaiting && editedAfter(object, checkedAt);
  }
  const observation: Observation & { check(final: boolean): void; settle(): void } = {
    finish(result) {
      if (complete) return result;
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
        const settle = () => this.settle();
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
          // So that check follows no more what a library's object now holds: done here.
          if (baseline !== undefined && library?.isFollowed(object) === true && !library.outgrew(object, changed)) followTouchable(object);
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
      notifyAliases({ one: null, many: changed }, editOf(changed));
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

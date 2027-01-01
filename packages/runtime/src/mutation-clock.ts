/**
 * Mutation clock for checking whether a value changed in place since a prior observation.
 *
 * Kept separate from `mutation.ts` so components, effects, row caches, and text views
 * can read timestamps without pulling in the mutation-barrier / foreign-observation machinery.
 */
import { endsWalk } from './handles';
import { advanceWriteEpoch } from './write-epoch';

const arrayIsArray = Array.isArray;
const objectProto = Object.prototype;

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
export function ownFields(value: object, fields: Fields): readonly [name: string, held: unknown][] | null {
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
 * Every observed edit stamps the object it changed with a new time. A reader
 * that keeps the time it last looked at a value can then ask whether the value
 * changed in place since, without being notified of every edit: a component
 * whose parent passes the same `item` again updates only if `item` was edited.
 */
export let clock = 0;
const editedAt = new WeakMap<object, number>();

// Until a reader asks for the time, no reader can compare an edit with one, so
// edits need no record. Most programs have no such reader: no props, no row cache.
let timed = false;

export function isObject(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

/** `key`: the field a store changed, where that is all it changed. */
export function stamp(object: object, key?: PropertyKey): void {
  advanceWriteEpoch();
  if (!timed) return;
  if (fieldsAsked) stampField(object, key);
  editedAt.set(object, ++clock);
}

export function editedAfter(object: object, time: number): boolean {
  return timed && (editedAt.get(object) ?? 0) > time;
}

/** When the fields of an object were stored, and when it was last edited in a way that no field tells. */
interface FieldEdits {
  whole: number;
  readonly stored: Map<PropertyKey, number>;
}

/** An object without a record here was edited as a whole at its time in `editedAt`. */
const fieldEdits = new WeakMap<object, FieldEdits>();

/** Set by the first reader that names the fields it reads. Until then a store keeps no more than its object's time. */
export let fieldsAsked = false;

/** A reader names the fields it reads: from here on, each store is noted by field as well. */
export function askFields(): void {
  fieldsAsked = true;
}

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
  if (!isObject(value)) return false;
  // Asked before the time is: nothing would have noted an edit of it.
  if (firstLook?.(value) === true) return true;
  if (time === clock) return false;
  return fields === undefined
    ? editedBelow(value, time, null, false)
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
  if (!isObject(value)) return false;
  return firstLook?.(value) === true || time !== clock && editedBelow(value, time, null, true);
}

/** `mutatedSince` for a caller that only passes `value` on, and shows nothing by it. */
export function editedSince(value: unknown, time: number): boolean {
  return time !== clock && isObject(value) && editedBelow(value, time, null, false);
}

/** Passed to `rowList.map`/`from` for pure non-closed row reuse so `row-list.ts` never statically imports `mutation.ts`. */
export const reuseRow = Object.freeze({
  time: mutationTime,
  needs: rowNeedsEvaluation,
});

/**
 * `seen`: the objects gone through already, or null for the first. It is made with the first object that `value` holds: a
 * row's item is most often text and numbers alone, and a list asks this of each of its rows.
 */
function editedBelow(value: object, time: number, seen: Set<object> | null, uncertain: boolean): boolean {
  try {
    return editedWithin(value, time, seen, uncertain);
  } catch {
    return uncertain;
  }
}

/**
 * Whether what `container` holds is in the part of a library's large object that nothing follows (`library-objects.ts`,
 * `isBeyond`): no edit of it was ever noted. Null until there is such an object.
 */
let beyond: ((container: object, value: object) => boolean) | null = null;

export function leaveOut(test: (container: object, value: object) => boolean): void {
  beyond = test;
}

/**
 * A view, an effect or another reader goes by `value` from now on, and by all that it reaches, and has to hear of a change
 * there. Only a library's objects need this said (`library-objects.ts`, `show`): nothing compares one that nobody goes by. Null
 * until there is such an object, and most programs never have one.
 */
export let noteReader: ((value: unknown) => void) | null = null;

/** Whether nobody went by `value` until now, so that nothing can tell if it changed. It is gone by from here on. */
let firstLook: ((value: object) => boolean) | null = null;

/** Whether a library made `value`: an object with a life of its own, and not a list. */
export let isOfLibrary: ((value: unknown) => boolean) | null = null;

/** `library-objects.ts` has the first object that is compared only where someone goes by it. */
export function askReaders(
  note: (value: unknown) => void, first: (value: object) => boolean, ofLibrary: (value: unknown) => boolean,
): void {
  noteReader = note;
  firstLook = first;
  isOfLibrary = ofLibrary;
}

function editedWithin(value: object, time: number, seen: Set<object> | null, uncertain: boolean): boolean {
  if (seen?.has(value) === true) return false;
  seen?.add(value);
  if ((editedAt.get(value) ?? 0) > time) return true;
  if (endsWalk(value)) return false;
  const below = (item: unknown) => isObject(item) && beyond?.(value, item) !== true
    && editedBelow(item, time, seen ??= new Set([value]), uncertain);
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

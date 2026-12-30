/**
 * Mutation clock for checking whether a value changed in place since a prior observation.
 *
 * Kept separate from `mutation.ts` so components, effects, row caches, and text views
 * can read timestamps without pulling in the mutation-barrier / foreign-observation machinery.
 */
import { advanceWriteEpoch } from './write-epoch';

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

export function isObject(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

export function stamp(object: object): void {
  advanceWriteEpoch();
  if (timed) editedAt.set(object, ++clock);
}

export function currentClock(): number {
  return clock;
}

export function editedAfter(object: object, time: number): boolean {
  return timed && (editedAt.get(object) ?? 0) > time;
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

/** Whether an observed edit since `time` changed `value` or data reachable from it. */
export function mutatedSince(value: unknown, time: number): boolean {
  if (time === clock || !isObject(value)) return false;
  return editedBelow(value, time, new Set(), false);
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

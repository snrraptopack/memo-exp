/**
 * An answer that says what is already known.
 *
 * A read is asked again, or its live connection opens again, and the server often answers the same. The answer is new
 * objects all the same, and everything on the page that reads them would run again and change nothing. So an answer
 * equal to the data that is there leaves that data in place.
 *
 * The comparison is with the data as it is now, with what the app edited in it. An answer that undoes an edit differs
 * from it, and is taken.
 *
 * Only what nobody could tell from the answer is kept. Whatever cannot be seen for certain counts as different, which
 * costs a reader one more run: the answer is right either way.
 */

/** `current` if `next` is equal to it in all it holds, and otherwise `next`. */
export function keepEqual<T>(current: T, next: T): T {
  if (Object.is(current, next)) {
    return current;
  }
  try {
    return isEqual(current, next, new Map(), new Map()) ? current : next;
  } catch {
    // It cannot be looked into: a proxy whose traps throw, or data too deep to follow.
    return next;
  }
}

/** Whether an answer is the very object that is there, which may have been added to since. Text and numbers cannot be. */
export function isSameObject(current: unknown, next: unknown): boolean {
  return Object.is(current, next) && (typeof next === 'object' && next !== null || typeof next === 'function');
}

/** The objects of the one side that were met, each with the one that stood in its place on the other. */
type Met = Map<object, object>;

/**
 * Whether two values are equal in all they hold: text, numbers, arrays, plain objects, dates, maps and sets, which is
 * what an answer is made of. Any other object is equal only to itself, as what it holds cannot be seen.
 *
 * Two places that hold the same object must do so on both sides (`Met`): an edit in one place then shows in the other.
 * So an object both sides hold is followed as well, for what it holds may stand elsewhere too.
 */
function isEqual(left: unknown, right: unknown, metLeft: Met, metRight: Met): boolean {
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return Object.is(left, right);
  }
  if (metLeft.has(left) || metRight.has(right)) {
    return metLeft.get(left) === right && metRight.get(right) === left;
  }
  metLeft.set(left, right);
  metRight.set(right, left);

  const kind: unknown = Object.getPrototypeOf(left);

  if (kind !== Object.getPrototypeOf(right)) {
    return false;
  }
  if (kind === Array.prototype || kind === Object.prototype || kind === null) {
    return Array.isArray(left) === Array.isArray(right) && haveEqualFields(left, right, metLeft, metRight);
  }
  if (kind === Date.prototype) {
    return Object.is((left as Date).getTime(), (right as Date).getTime()) && haveEqualFields(left, right, metLeft, metRight);
  }
  if (kind === Map.prototype || kind === Set.prototype) {
    return haveEqualFields([...left as Iterable<unknown>], [...right as Iterable<unknown>], metLeft, metRight)
      && haveEqualFields(left, right, metLeft, metRight);
  }
  return left === right;
}

/**
 * The same fields with equal values, and in the same order, which a page that lists them shows. An empty place in a
 * list is no field, and one that holds `undefined` is.
 *
 * A getter is never called: it may throw, or do something, and the app has not asked for it. What it would give cannot
 * be seen then, so objects with one are different.
 */
function haveEqualFields(left: object, right: object, metLeft: Met, metRight: Met): boolean {
  const keys = Reflect.ownKeys(left);
  const others = Reflect.ownKeys(right);

  if (keys.length !== others.length) {
    return false;
  }
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]!;

    if (key !== others[index]) {
      return false;
    }
    const field = Object.getOwnPropertyDescriptor(left, key);
    const other = Object.getOwnPropertyDescriptor(right, key);

    if (field === undefined || other === undefined || !('value' in field) || !('value' in other)) {
      return false;
    }
    if (field.enumerable !== other.enumerable || field.writable !== other.writable) {
      return false;
    }
    if (!isEqual(field.value, other.value, metLeft, metRight)) {
      return false;
    }
  }
  return true;
}

/**
 * An answer that says what is already known.
 *
 * A read is asked again, or its live connection opens again, and the server often answers the same. The answer is new
 * objects all the same, and everything on the page that reads them would run again and change nothing. So an answer
 * equal to the data that is there leaves that data in place.
 *
 * The comparison is with the data as it is now, with what the app edited in it. An answer that undoes an edit differs
 * from it, and is taken.
 */

/** `current` if `next` is equal to it in all it holds, and otherwise `next`. */
export function keepEqual<T>(current: T, next: T): T {
  return isEqual(current, next, new Map(), new Map()) ? current : next;
}

/** The objects of the one side that were met, each with the one that stood in its place on the other. */
type Met = Map<object, object>;

/**
 * Whether two values are equal in all they hold: text, numbers, arrays, plain objects, dates, maps and sets, which is
 * what an answer is made of. Any other object is equal only to itself, as what it holds cannot be seen.
 *
 * Two places that hold the same object must do so on both sides (`Met`): an edit in one place then shows in the other.
 */
function isEqual(left: unknown, right: unknown, metLeft: Met, metRight: Met): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false;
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
  if (kind === Array.prototype) {
    return areEqual(left as unknown[], right as unknown[], metLeft, metRight);
  }
  if (kind === Object.prototype || kind === null) {
    return haveEqualFields(left as Fields, right as Fields, metLeft, metRight);
  }
  if (kind === Date.prototype) {
    return Object.is((left as Date).getTime(), (right as Date).getTime());
  }
  if (kind === Map.prototype || kind === Set.prototype) {
    return areEqual([...left as Iterable<unknown>], [...right as Iterable<unknown>], metLeft, metRight);
  }
  return false;
}

type Fields = Readonly<Record<string, unknown>>;

/** The same fields with equal values, and in the same order, which a page that lists them shows. */
function haveEqualFields(left: Fields, right: Fields, metLeft: Met, metRight: Met): boolean {
  const names = Object.keys(left);
  const others = Object.keys(right);

  if (names.length !== others.length) {
    return false;
  }
  for (let index = 0; index < names.length; index++) {
    const name = names[index]!;

    if (name !== others[index] || !isEqual(left[name], right[name], metLeft, metRight)) {
      return false;
    }
  }
  return true;
}

function areEqual(left: readonly unknown[], right: readonly unknown[], metLeft: Met, metRight: Met): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index++) {
    if (!isEqual(left[index], right[index], metLeft, metRight)) {
      return false;
    }
  }
  return true;
}

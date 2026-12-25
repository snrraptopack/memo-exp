import type { Identity } from './list-index';

/** Array-child traversal, independent of authored method names. */
export interface ValueRow {
  readonly identity: Identity;
}

export interface RowOperations<Row extends ValueRow> {
  identity(value: unknown, index: number): Row['identity'];
  create(identity: Row['identity'], value: unknown): Row;
  remove(row: Row): void;
  removeAll?(removed: readonly Row[], superseded?: () => boolean): void;
}

export interface ListValues<Row extends ValueRow> {
  readonly rows: Row[];
  readonly values: unknown[];
}

const arrayValues = Array.prototype[Symbol.iterator];

/**
 * The items `Array.from(items)` would iterate. An array that iterates with the
 * intrinsic iterator gives its own elements in order, holes as `undefined`, so
 * it is read directly (`dense`). Anything else is collected the way `Array.from`
 * collects it: through its iterator, or as an array-like.
 */
export function iteratedItems(items: unknown): readonly unknown[] {
  if (Array.isArray(items) && items[Symbol.iterator] === arrayValues) return items;
  return Array.from(items as Iterable<unknown> | ArrayLike<unknown>);
}

/** Native LengthOfArrayLike, including non-integer lengths supplied by proxies. */
export function readListLength(items: readonly unknown[]): number {
  // Unary + retains ToNumber errors for Symbols/BigInts. Arithmetic implements
  // ToLength without mutable Math methods or converting an object twice.
  const requestedLength = +items.length;
  if (!(requestedLength > 0)) {
    return 0;
  }
  const maximumLength = 9_007_199_254_740_991;
  const cappedLength = requestedLength < maximumLength ? requestedLength : maximumLength;
  return cappedLength - (cappedLength % 1);
}

/**
 * Match native array child traversal: capture the length, skip absent indices,
 * include inherited indices, and read each present value once. Calling an
 * authored `items.map` here would execute unrelated application code.
 */
export function readListValues<Row extends ValueRow>(
  items: readonly unknown[],
  take: (value: unknown, index: number) => Row,
  superseded?: () => boolean,
): ListValues<Row> {
  const rows: Row[] = [];
  const values: unknown[] = [];
  const length = readListLength(items);
  for (let index = 0; index < length && !superseded?.(); index++) {
    if (!(index in items)) {
      continue;
    }
    // A proxy's has trap can replace the list before its get trap runs.
    if (superseded?.()) break;
    const value = items[index];
    if (superseded?.()) break;
    rows.push(take(value, index));
    values.push(value);
  }
  return { rows, values };
}

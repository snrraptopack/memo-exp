import { readListValues, type RowOperations, type ListValues, type ValueRow } from '../src/list-values';

/** General first-unused matching, with a new lookup for every reconciliation. */
export function reconcileList<Row extends ValueRow>(
  previous: readonly Row[],
  items: readonly unknown[],
  operations: RowOperations<Row>,
): ListValues<Row> {
  const unused = new Map<Row['identity'], Row>();
  const duplicates: Row[] = [];
  for (const row of previous) {
    if (unused.has(row.identity)) {
      duplicates.push(row);
    } else {
      unused.set(row.identity, row);
    }
  }

  const next = readListValues(items, (value, index) => {
    const identity = operations.identity(value, index);
    const row = unused.get(identity);
    if (row !== undefined) {
      unused.delete(identity);
      return row;
    }
    return operations.create(identity, value);
  });

  for (const row of unused.values()) {
    operations.remove(row);
  }
  for (const row of duplicates) {
    operations.remove(row);
  }
  return next;
}

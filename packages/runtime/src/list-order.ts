/**
 * The rows a reorder keeps in place, for both element rows and value ranges.
 *
 * Longest increasing subsequence over `seq` (values; -1 = new item, skipped).
 * Returns the POSITIONS in seq that form one LIS — those rows stay put.
 * Verified cyclic shifts use O(n); other shapes use O(n log n) patience sorting.
 */
// M5.8: LIS working buffers are pooled module-wide (lisPositions calls no
// user code, so there is no reentrancy) — a 1000-row reorder used to
// allocate three fresh arrays per call.
const lisInLis: boolean[] = [];
const lisTails: number[] = [];
const lisPrev: number[] = [];

/** Place runs of new and displaced rows. The adapter owns the nodes within a row. */
export function placeRows<Row extends { position: number }>(
  rows: readonly Row[], ordered: boolean, anchor: Node,
  first: (row: Row) => Node | null,
  insert: (rows: readonly Row[], start: number, end: number, before: Node) => void,
  createdCount?: number,
): void {
  const n = rows.length;
  if (n === 0) return;
  const lis = ordered ? null : lisRows(rows);
  let remaining = ordered ? (createdCount ?? -1) : lis!.moved;
  if (remaining === 0) return;

  const stays = (i: number) => rows[i]!.position >= 0 && (lis === null || lis.kept[i] === 1);
  let before = anchor;
  let beforeIndex = n;
  const targetBefore = (after: number): Node => {
    for (let j = after; j < beforeIndex; j++) {
      const node = first(rows[j]!);
      if (node !== null) {
        before = node;
        beforeIndex = j;
        return before;
      }
    }
    beforeIndex = after;
    return before;
  };

  let i = n - 1;
  while (i >= 0) {
    if (stays(i)) {
      i--;
      continue;
    }
    let start = i;
    while (start > 0 && !stays(start - 1)) start--;
    insert(rows, start, i, targetBefore(i + 1));
    if (remaining > 0) {
      remaining -= i - start + 1;
      if (remaining === 0) break;
    }
    let found = false;
    for (let at = start; at <= i; at++) {
      const node = first(rows[at]!);
      if (node !== null) {
        before = node;
        beforeIndex = at;
        found = true;
        break;
      }
    }
    if (!found) beforeIndex = start;
    i = start - 1;
  }
}

function lisRows<Row extends { position: number }>(rows: readonly Row[]): { readonly kept: Uint8Array; readonly moved: number } {
  const n = rows.length;
  // Fresh buffer per call so reentrant DOM mutations during placement never share state.
  const kept = new Uint8Array(n);
  if (n === 0) return { kept, moved: 0 };

  const first = rows[0]!.position;
  const offset = first;
  if (offset > 0 && offset < n) {
    let expected = first;
    let cyclic = true;
    for (let i = 0; i < n; i++) {
      if (rows[i]!.position !== expected) { cyclic = false; break; }
      if (++expected === n) expected = 0;
    }
    if (cyclic) {
      const split = n - offset;
      const keepFirst = n - offset > offset;
      let moved = 0;
      for (let i = 0; i < n; i++) {
        if (keepFirst ? i < split : i >= split) kept[i] = 1;
        else moved++;
      }
      return { kept, moved };
    }
  }

  const tails = lisTails;
  const prev = lisPrev;
  prev.length = n;
  tails.length = 0;
  for (let i = 0; i < n; i++) {
    prev[i] = -1;
    const v = rows[i]!.position;
    if (v < 0) continue;
    const len = tails.length;
    if (len === 0 || rows[tails[len - 1]!]!.position < v) {
      if (len > 0) prev[i] = tails[len - 1]!;
      tails.push(i);
    } else {
      let lo = 0;
      let hi = len;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[tails[mid]!]!.position < v) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = i;
      if (lo > 0) prev[i] = tails[lo - 1]!;
    }
  }

  let cur = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (cur >= 0) {
    kept[cur] = 1;
    cur = prev[cur]!;
  }
  return { kept, moved: n - tails.length };
}

export function lisPositions(seq: number[], start: number, end: number): boolean[] {
  const n = seq.length;
  const inLis = lisInLis;
  // A complete cyclic shift has two increasing runs. Prove it from the
  // evaluated old positions, then keep the longer run without sorting.
  // This proof accepts any producer; additions, gaps and duplicates fail it.
  const first = seq[start]!;
  const offset = first - start;
  const length = end - start;
  if (offset > 0 && offset < length) {
    let expected = first;
    let cyclic = true;
    for (let i = start; i < end; i++) {
      if (seq[i] !== expected) { cyclic = false; break; }
      if (++expected === end) expected = start;
    }
    if (cyclic) {
      inLis.length = n;
      const split = end - offset;
      // Equal runs use the smaller tails, matching patience sorting below.
      const keepFirst = length - offset > offset;
      for (let i = start; i < end; i++) inLis[i] = keepFirst ? i < split : i >= split;
      return inLis;
    }
  }
  const tails = lisTails; // tails[k] = position in seq of the smallest tail for length k+1
  const prev = lisPrev;
  inLis.length = n;
  prev.length = n;
  tails.length = 0;
  for (let i = start; i < end; i++) {
    inLis[i] = false;
    prev[i] = -1;
  }

  for (let i = start; i < end; i++) {
    const v = seq[i]!;
    if (v < 0) continue;
    const len = tails.length;
    if (len === 0 || seq[tails[len - 1]!]! < v) {
      if (len > 0) prev[i] = tails[len - 1]!;
      tails.push(i);
    } else {
      let lo = 0;
      let hi = len;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (seq[tails[mid]!]! < v) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = i;
      if (lo > 0) prev[i] = tails[lo - 1]!;
    }
  }

  let cur = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (cur >= 0) {
    inLis[cur] = true;
    cur = prev[cur]!;
  }
  return inLis;
}

/**
 * Rows of a `map` call that a text site shows directly, in the old compiler's
 * list shape: compiled rows reconciled from the array, with no render value,
 * capture array or nested value slot per row (`compiler/src/optimize/row-lists.ts`).
 *
 * The compiler proved the callback is an arrow `(item, index) => <element …>`
 * whose `key`, if any, is its first dynamic attribute. Calling the compiled row
 * instead of the callback evaluates the same expressions in the same order: per
 * item, the key, then the other attributes and children as written.
 *
 * Row identity and matching are the general path's (`render-value.ts`,
 * `list-index.ts`): the normalized key, or `#` and the index without
 * a key; each identity reuses its first previous row; old duplicates are never
 * reused; unmatched rows are removed in their old order, then old duplicates.
 * What differs is only the cost: a row still at its position needs no lookup or
 * string, the identity index is kept across passes instead of rebuilt, moves
 * follow the longest increasing subsequence, and a list that is the whole of
 * its parent clears in one call.
 */
import { createComputation, publishVersion, runningReadsChanged, trackRead } from './computation';
import { buildInScope, reserveCreationScope, type CreationScope } from './creation-scope';
import { iteratedItems, readListLength } from './list-values';
import { identityOf, ListPass, type Identity, type ListRow } from './list-index';
import { placeRows } from './list-order';
import { openListWindow, type RowGap } from './list-window';
import {
  beginDeferredRemoval, disposeBeforeRemoving, flushDeferredRemovals, leaveInUse,
  removedWithEnclosing, removeOwnedNode, removeUnlessEnclosed, staysToLeave, takeDeferredRemovals,
} from './leave-bridge';
import type { RenderOwner } from './render-value';
import { writeEpoch } from './write-epoch';

export interface RowEntry {
  /** The row's only root, an element. */
  readonly node: ChildNode;
  /** Evaluate the row's sites again, now for `item` at `index`. */
  update(item: unknown, index: number): void;
  /** Left out when the row holds nothing to release, which saves a closure per row. */
  dispose?(): void;
}

/** The row's `key` attribute, evaluated first; null when the row has no key. */
export type RowKey = (item: unknown, index: number) => unknown;
/** Create a row and evaluate its sites, except the key. */
export type RowFactory = (item: unknown, index: number) => RowEntry;

interface Row extends ListRow {
  readonly entry: RowEntry;
  /** Last item supplied to the entry; targeted refreshes must keep its index. */
  item: unknown;
  /** The key last evaluated; a primitive key that stays the same keeps its identity. */
  key: unknown;
  index: number;
  /** Last mutationTime when this row was evaluated (used when `unedited === 1`), or -1. */
  time: number;
  /** Tracked reads captured during creation/update when `unedited === 1`, or null when none. */
  comp: ReturnType<typeof createComputation> | null;
}

/**
 * Lightweight descriptor returned by `uneditedItems` so `reconcile` can skip WeakMap
 * lookups entirely when no item was edited and avoid checking unknown-edit sentinels per row.
 */
export interface UneditedRecord {
  readonly editedAt: WeakMap<object, number>;
  readonly before: number;
  readonly changed: boolean;
}

/** Pure non-closed row-reuse hooks supplied by `mutation.ts` (`reuseRow`) so `row-list.ts` never imports `mutation.ts`. */
export interface ReuseRow {
  readonly time: () => number;
  readonly needs: (value: unknown, time: number) => boolean;
}

/**
 * Which items a list's edits left alone since its last pass:
 * - `true` / `UneditedRecord` / predicate: closed list (`compiler/src/optimize/closed-lists.ts`).
 * - `ReuseRow`: compiler-proven pure non-closed list whose surviving rows skip updates when their
 *   item identity, mutation clock (`needs`), and tracked reads are unchanged.
 * - `false`: evaluate every row on every pass.
 */
export type Unedited = boolean | ReuseRow | ((item: unknown) => boolean) | UneditedRecord;

/**
 * For rows that also read state outside their list: `unedited` when nothing the site read has
 * changed since its last pass, so only item edits brought it here; otherwise every row is
 * evaluated (false). The site's computation is running and keeps its reads across passes
 * (`begin(false)`), so `changed` still compares them with what the last pass saw.
 */
export function whenQuiet(unedited: Unedited): Unedited {
  return runningReadsChanged() ? false : unedited;
}

/**
 * The items edited since `before` edits, for a closed list (`compiler/src/optimize/closed-lists.ts`).
 * `editedAt` maps an item to the count of the edit that last changed it; an edit whose item is not
 * known sets the map itself, and then every item counts as edited.
 */
export function uneditedItems(editedAt: WeakMap<object, number>, before: number, now: number): Unedited {
  if (before !== now && (editedAt.get(editedAt) ?? 0) > before) return false;
  return { editedAt, before, changed: before !== now };
}

export interface RowList {
  /**
   * `receiver.map(row)`: reconcile the rows. A receiver that is not an array has
   * its own `map`, which decides the items.
   *
   * `unedited`: the compiler proved rows show only their item and index, and that
   * no item was edited since the last call (`true`), or which items were not (a
   * predicate, `uneditedItems`; `compiler/src/optimize/closed-lists.ts`). A row
   * keeping such an item, and its index if it reads one, then has nothing to evaluate.
   */
  map(receiver: readonly unknown[] | { map(callback: (item: unknown) => void): unknown }, unedited?: Unedited): void;
  /**
   * `Array.from(items, row)`: reconcile the rows with the items `Array.from`
   * iterates (`iteratedItems`), where a hole is an `undefined` item.
   */
  from(items: unknown, unedited?: Unedited): void;
  /** Register a binding compared strictly with the row key, before the first map. */
  route(peek: () => unknown, version: () => number, key?: object): void;
  /** Enable invalidation tracking when a row handler can mutate its props (`invalidate`). */
  watch(): void;
  /** Unsupported keys need the authored map again. */
  changed(): boolean;
  /** Refresh only rows matching a routed binding's previous or current value. */
  refresh(computation?: ReturnType<typeof createComputation>): void;
  /**
   * A row observed an edit of what it shows, such as its props object, in a
   * handler. Rows have no own updates; the site that maps them runs again.
   */
  invalidate(): void;
  dispose(): void;
}

interface Route {
  readonly peek: () => unknown;
  readonly version: () => number;
  readonly key: object | undefined;
  readonly computation: ReturnType<typeof createComputation> | null;
  value: unknown;
  seen: number;
  ready: boolean;
}

function firstNode(row: Row): Node {
  return row.entry.node;
}

function isObjectOrFn(value: unknown): boolean {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function isPrimitiveKey(value: unknown): boolean {
  return value !== null && value !== undefined && typeof value !== 'object' && typeof value !== 'function';
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Whether a closed-list item was left untouched before and during the current pass. */
function itemKept(
  item: unknown,
  unedited: Unedited,
  record: UneditedRecord | null,
  predicate: ((item: unknown) => boolean) | null,
  startEpoch: number,
): boolean {
  if (unedited === true) return true;
  if (record !== null) {
    if (!record.changed && writeEpoch() === startEpoch) return true;
    if (item === null || typeof item !== 'object') return true;
    const midPass = writeEpoch() !== startEpoch;
    if (!record.changed && !midPass) return true;
    if (midPass && (record.editedAt.get(record.editedAt) ?? 0) > record.before) return false;
    return (record.editedAt.get(item) ?? 0) <= record.before;
  }
  return predicate!(item);
}

/** An absent key depends on position. Object keys run authored conversion. */
function canReuseKey(row: Row, index: number, indexed: boolean): boolean {
  if (row.key === null || row.key === undefined) return row.index === index;
  if (isObjectOrFn(row.key)) return false;
  return !indexed || row.index === index;
}

/** Whether `row` is an unused, non-duplicate candidate holding the exact same `item`. */
function directMatch(row: Row | undefined, item: unknown, stamp: number): row is Row {
  return row !== undefined && Object.is(row.item, item) && row.taken !== stamp && !row.duplicate;
}

/** A list whose committed rows a server's view prints in order (`view.ts`, `ViewRows`). */
export interface PrintedRowList extends RowList {
  /**
   * The committed rows, in order: their nodes are what the browser's anchor has before it. The
   * array itself, which the list replaces on commit: one method keeps browser lists small.
   */
  committed(): readonly { readonly entry: RowEntry }[];
}

/**
 * A server's row list: the same reconciliation with no anchor (`view.ts`, `viewRowList`). Nothing
 * reads where a row's node is, so nothing is placed, moved or detached; after every commit the
 * committed rows are what the view prints. Removed rows are disposed in order (`disposeRow`), and
 * a cleanup that throws stops the rest, as in a browser's list sharing its parent; the rows have
 * left the committed rows either way, and such a throw during a settlement fails the render.
 */
export function createPrintedRowList(
  owner: RenderOwner, key: RowKey | null, create: RowFactory,
  keyPath: readonly string[] | null | undefined,
  scope: CreationScope | undefined,
): PrintedRowList {
  return createRowList(null, owner, key, create, keyPath, scope);
}

/**
 * A browser's row list, before `anchor`. A server's has none (`createPrintedRowList`), which is
 * one function rather than a wrapper around a shared one, so a browser's bundle carries no call.
 */
export function createRowList(
  anchor: Text | null, owner: RenderOwner, key: RowKey | null, create: RowFactory,
  /**
   * The compiler-proven member chain from the item to its key, for routing. Null
   * when the items are records of plain fields (`optimize/closed-lists.ts`), whose
   * key needs no check that a field read gives the same value again.
   */
  keyPath?: readonly string[] | null,
  /**
   * Each row is numbered under this list, by its index when it is built (`adoption.ts`). A server's
   * view passes the number it reserved, or nothing when unnumbered, where this reserves none either.
   */
  scope: CreationScope | undefined = reserveCreationScope(),
): PrintedRowList {
  if (anchor !== null && anchor.data !== '') anchor.data = '';
  let rows: Row[] = [];
  /** Rows created by a pass that threw before committing them. */
  let pending: Row[] | null = null;
  let disposed = false;
  let routes: Route[] | null = null;
  let canRoute = false;
  /** If set, every committed row's raw key equals this number plus its position. */
  let keyBase: number | undefined;
  /** If set, every committed row's sequential numeric identity equals this number plus its position. */
  let identityBase: number | undefined;
  /** The last pass finished, so every row shows its item. */
  let settled = false;
  /** A row edited what it shows (`invalidate`). */
  let invalidated = false;
  /** The committed array had holes, so a row's index may differ from its position. */
  let holes = false;
  /** Compiled rows take `(item, index)` only if they read the index. */
  const indexed = create.length > 1;

  function stableKey(item: unknown, key: unknown): boolean {
    if (keyPath === null) return true;
    if (keyPath === undefined) return false;
    let value = item;
    for (const member of keyPath) {
      if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, member);
      if (descriptor === undefined || !('value' in descriptor)) return false;
      value = descriptor.value;
    }
    return Object.is(value, key);
  }

  function routeChanged(route: Route): boolean {
    return !route.ready || route.version() !== route.seen;
  }

  /** Locate the single committed row matching a routed primitive key, or `undefined`. */
  function findRoutedRow(value: unknown): Row | undefined {
    if (keyBase !== undefined) {
      if (!isSafeInt(value)) return undefined;
      const position = value - keyBase;
      return position >= 0 && position < rows.length ? rows[position] : undefined;
    }
    // Primitive row keys cannot strictly equal an object, null or undefined.
    if (!isPrimitiveKey(value)) return undefined;
    identities ??= new ListPass(rows, pass, null, greatest).lookup();
    const row = identities.get(identityOf(value, 0));
    return row !== undefined && row.key === value ? row : undefined;
  }

  /** Shared bindings wake the owner once per list, never once per row. */
  function syncRoutes(): void {
    if (routes === null) return;
    for (let index = 0; index < routes.length; index++) {
      const route = routes[index]!;
      const computation = route.computation;
      computation?.begin();
      if (route.key !== undefined) trackRead(route.version, null, route.key);
      route.value = route.peek();
      computation?.end();
      route.seen = route.version();
      route.ready = true;
    }
  }

  /**
   * A row's disposal, then its node's removal (`remove`; none when an enclosing region removes it):
   * what the row holds leaves with it.
   */
  function disposeRow(row: Row, remove?: () => void): void {
    const dispose = row.entry.dispose;
    if (dispose !== undefined) disposeBeforeRemoving([row.entry.node], () => dispose.call(row.entry), remove);
    else remove?.();
  }

  /** Dispose a connected row with nested disposals using zero-closure deferral. */
  function disposeDeferred(entry: RowEntry, target: Text): void {
    const node = entry.node;
    const own = beginDeferredRemoval(node);
    try {
      entry.dispose!();
    } finally {
      if (own) {
        const waiting = takeDeferredRemovals();
        try {
          removeOwnedNode(target, node);
        } finally {
          flushDeferredRemovals(waiting);
        }
      } else {
        removeOwnedNode(target, node);
      }
    }
  }

  function disposeAndDetach(row: Row): void {
    // Replacing a raw key can retire a single row outside removeRows.
    if (anchor === null) {
      disposeRow(row);
      return;
    }
    if (leaveInUse()) {
      disposeRow(row, () => removeOwnedNode(anchor, row.entry.node));
      return;
    }
    if (row.entry.dispose === undefined) {
      removeOwnedNode(anchor, row.entry.node);
      return;
    }
    disposeDeferred(row.entry, anchor);
  }

  /**
   * Whether the anchor's parent holds exactly `removed` and the anchor, last, so one call clears
   * it. Checked when the clear happens: code run since (a cleanup, a sibling's `ref` cleanup) can
   * have moved a row out or put a node the list does not own in its place (a review of
   * `ab37edf4`). A row staying to leave would be cut short.
   */
  function holdsOnly(removed: readonly Row[], remaining: number): boolean {
    const parent = anchor!.parentNode;
    if (remaining !== 0 || parent === null || parent.lastChild !== anchor) return false;
    // A static child or a preceding slot's text anchor rules out a bulk
    // clear. Avoid materializing a live NodeList just before all the edits.
    // Duplicates may be disposed out of DOM order, so check membership.
    const first = parent.firstChild;
    if (first !== removed[0]?.entry.node && !removed.some(row => row.entry.node === first)) return false;
    if (parent.childNodes.length !== removed.length + 1) return false;
    for (const row of removed) {
      if (row.entry.node.parentNode !== parent) return false;
      if (leaveInUse() && staysToLeave(row.entry.node)) return false;
    }
    return true;
  }

  /** Take `removed` out: in one call when the parent holds only them, otherwise one by one. */
  function takeOut(removed: readonly Row[], remaining: number): void {
    if (holdsOnly(removed, remaining)) (anchor!.parentNode as ParentNode).replaceChildren(anchor!);
    else for (const row of removed) removeOwnedNode(anchor!, row.entry.node);
  }

  /**
   * Dispose and detach `removed` in the given order. With no row left, a parent
   * that holds only these rows and the anchor clears in one call.
   */
  function removeRows(removed: readonly Row[], remaining: number): void {
    // A server's: disposed in order, with nothing to take out (`createPrintedRowList`).
    if (anchor === null) {
      for (const row of removed) disposeRow(row);
      return;
    }
    // Inside a node an enclosing region removes, the rows go after that node has gone, by then
    // usually off the page (`removeUnlessEnclosed`).
    if (removedWithEnclosing(anchor)) {
      try {
        for (const row of removed) disposeRow(row);
      } finally {
        removeUnlessEnclosed(anchor, () => takeOut(removed, remaining));
      }
      return;
    }
    if (!holdsOnly(removed, remaining)) {
      if (!leaveInUse()) {
        let parent = anchor.parentNode;
        for (let i = 0; i < removed.length; i++) {
          const row = removed[i]!;
          if (row.entry.dispose === undefined) {
            if (parent !== null && row.entry.node.parentNode === parent) parent.removeChild(row.entry.node);
          } else {
            disposeAndDetach(row);
            parent = !leaveInUse() ? anchor.parentNode : null;
          }
        }
        return;
      }
      for (const row of removed) disposeAndDetach(row);
      return;
    }
    // Rows with nothing to dispose hold no region and run no code: no frame, and the check just
    // made still holds.
    if (!removed.some((row) => row.entry.dispose !== undefined)) {
      (anchor.parentNode as ParentNode).replaceChildren(anchor);
      return;
    }
    // A disposal can move nodes: `takeOut` checks again.
    const roots = leaveInUse() ? removed.map((row) => row.entry.node) : [anchor];
    disposeBeforeRemoving(roots, () => {
      for (const row of removed) row.entry.dispose?.call(row.entry);
    }, () => takeOut(removed, remaining));
  }

  /**
   * The first occurrence of each identity among the committed rows, kept
   * across passes and updated only for rows created, removed or mounted again.
   * A pass also enters its new first occurrences, so a later item with the same
   * identity becomes a duplicate. Built on first use.
   */
  let identities: Map<Identity, Row> | null = null;
  let pass = 0;
  /**
   * The largest number any row has had as its identity. A key above it is new, so
   * it needs no lookup, and a list keyed by growing ids never builds the index just
   * to create rows. Rows only leave, so it stays an upper bound.
   */
  let greatest = -Infinity;

  function recover(): void {
    // A key or row expression threw during the last pass. Its new rows were
    // never placed or committed; the committed rows still show valid items.
    if (pending === null) return;
    const created = pending;
    pending = null;
    // An interrupted pass may have inserted new identities in the retained map.
    identities = null;
    for (const row of created) {
      if (anchor === null) disposeRow(row);
      else disposeRow(row, () => row.entry.node.parentNode?.removeChild(row.entry.node));
    }
  }

  /** Reusable computation lent to pure non-closed rows that read no tracked state. */
  let spareComp: ReturnType<typeof createComputation> | null = null;
  /** Active `ReuseRow` hooks from the most recent pure non-closed pass, for `refresh()`. */
  let activeReuse: ReuseRow | null = null;

  /** Which rows exist, where the renderer says so (`list-window.ts`), and what the last pass was given. */
  const view = anchor === null || openListWindow === null ? null : openListWindow(anchor, more, false);
  let given: { readonly array: readonly unknown[]; readonly unedited: Unedited; readonly dense: boolean; readonly count: number } | null = null;
  /**
   * What the rows read that `more` made: outside the site's own computation, which runs again when it changes. Each call has
   * one of its own, so that it costs as much as it makes and not as much as all before it made.
   */
  let moreReads: ReturnType<typeof createComputation>[] = [];

  function endMoreReads(): void {
    if (moreReads.length > 0) {
      for (const reads of moreReads) reads.dispose();
      moreReads = [];
    }
  }

  /**
   * Where the window begins in `array`: one of its rows is where it was, counted from the start or from the end. The first,
   * the middle and the last are looked for, as each may have been taken out.
   */
  function placeOfWindow(array: readonly unknown[], count: number): number {
    const first = rows[0]!.index;
    for (const row of [rows[0]!, rows[rows.length >> 1]!, rows[rows.length - 1]!]) {
      for (const index of [row.index, row.index + count - given!.count]) {
        if (index < 0 || index >= count) continue;
        const item = array[index];
        if (Object.is(item, row.item) || (key !== null && identityOf(key(item, index), index) === row.identity)) {
          return Math.max(0, first + index - row.index);
        }
      }
    }
    return -1;
  }

  /** Make the rows that the window has come to have. The items are those of the last pass, and so is what the others show. */
  function more(): void {
    if (disposed || pending !== null || given === null) return;
    const { array, unedited, dense, count } = given;
    // Written in place since: the pass for that is still to come, and has the rows that the window has.
    if (readListLength(array) !== count) return;
    const reads = createComputation(() => {
      version++;
      publishVersion(versionKey!);
    }, owner.entity);
    moreReads.push(reads);
    reads.begin();
    try {
      reconcile(array, typeof unedited === 'object' && 'needs' in unedited ? unedited : true, dense, true);
    } finally {
      reads.end();
    }
    tellShown();
  }

  function tellShown(): void {
    if (view === null || disposed || pending !== null || given === null) return;
    const first = rows[0];
    const gaps: RowGap[] = [];
    if (first !== undefined) {
      const { from, to } = view;
      if (from > 0) gaps.push({ from: 0, count: from, before: first.entry.node });
      if (to < given.count) gaps.push({ from: to, count: given.count - to, before: null });
    }
    view.shown(first?.entry.node ?? null, gaps);
  }

  /** One more than the largest number a row has had in this list's region (`creation-scope.ts`). */
  let numbered = 0;

  /** Build a new row entry, capturing tracked reads when `reuse !== null`. */
  function makeRow(
    item: unknown, index: number, identity: Identity, rowKey: unknown,
    position: number, duplicate: boolean, stamp: number, reuse: ReuseRow | null,
  ): Row | null {
    const activePending = pending;
    let entry: RowEntry;
    let time = -1;
    let comp: ReturnType<typeof createComputation> | null = null;
    // Beside rows made before, whose numbers their nodes keep, a row takes the next one. Before
    // 2026-12-27 it took its index, which another row could have: the browser kept one of the two.
    const number = rows.length === 0 ? index : numbered;
    if (number >= numbered) numbered = number + 1;
    if (reuse === null) {
      entry = scope === undefined ? create(item, index) : buildInScope(scope, `r${number}`, () => create(item, index));
    } else {
      const c = spareComp ?? createComputation();
      spareComp = null;
      time = reuse.time();
      c.begin();
      try {
        entry = scope === undefined ? create(item, index) : buildInScope(scope, `r${number}`, () => create(item, index));
      } finally {
        c.end();
      }
      if (c.reusableForRow()) {
        spareComp = c;
      } else {
        c.share();
        comp = c;
      }
    }
    if (pending !== activePending || disposed) {
      entry.dispose?.();
      return null;
    }
    return { entry, item, identity, key: rowKey, index, position, duplicate, taken: stamp, time, comp };
  }

  /** Update an existing row, refreshing its mutation clock and tracked reads when `reuse !== null`. */
  function updateRow(row: Row, item: unknown, index: number, reuse: ReuseRow | null): void {
    row.item = item;
    if (reuse === null) {
      row.entry.update(item, index);
      return;
    }
    const c = row.comp ?? spareComp ?? createComputation();
    if (c === spareComp) spareComp = null;
    const time = reuse.time();
    c.begin();
    try {
      row.entry.update(item, index);
    } finally {
      c.end();
    }
    row.time = time;
    if (c.reusableForRow()) {
      row.comp = null;
      spareComp = c;
    } else {
      c.share();
      row.comp = c;
    }
  }

  /** Whether a pure non-closed row keeping its item needs no update on this pass. */
  function reuseClean(row: Row, item: unknown, reuse: ReuseRow): boolean {
    const now = reuse.time();
    if (row.time === now && row.comp === null) return true;
    // What the row read is compared first: that is a number or two, and `needs` goes through the whole item. Rows that
    // all read one state (`item.id === selected`) all run again when it changes, whatever their items say.
    if (row.comp?.changed() || reuse.needs(item, row.time) || now !== reuse.time()) return false;
    row.time = now;
    row.comp?.share();
    return true;
  }

  /** Verify `key(item, index)` still matches `row.key` and stays route-stable. `-1` = aborted, `0` = mismatch, `1` = ok. */
  function checkSameKey(row: Row, item: unknown, index: number, stamp: number, skipStable = false): -1 | 0 | 1 {
    const rowKey = key!(item, index);
    if (pass !== stamp || disposed) return -1;
    if (!Object.is(row.key, rowKey) || isObjectOrFn(rowKey) || (!skipStable && routes !== null && !stableKey(item, rowKey))) return 0;
    return 1;
  }

  /** Track consecutive integer base across sequential positions. */
  function stepBase(base: number | undefined, value: unknown, position: number): number | undefined {
    if (position === 0) return isSafeInt(value) ? value : undefined;
    return base !== undefined && isSafeInt(value) && value === base + position ? base : undefined;
  }

  /** Fast clear when emptying a list that has no duplicate-key disposal ordering to separate. */
  function fastClear(previous: Row[]): boolean {
    if (previous.length === 0) {
      settled = true;
      return true;
    }
    for (let i = 0; i < previous.length; i++) {
      if (previous[i]!.duplicate) return false;
    }
    rows = [];
    identities = null;
    keyBase = undefined;
    identityBase = undefined;
    greatest = -Infinity;
    holes = false;
    canRoute = routes !== null && key !== null;
    settled = true;
    removeRows(previous, 0);
    return true;
  }

  /**
   * Single-pass initial mount when no previous rows exist: skips ListPass, neighbor checks,
   * removed/placed bookkeeping, and the second position/base scan while preserving duplicate-key,
   * hole, throwing-key recovery, and reentrancy semantics.
   */
  function mountFresh(array: readonly unknown[], from: number, length: number, dense: boolean, stamp: number, reuse: ReuseRow | null): void {
    const next: Row[] = [];
    pending = next;
    let map: Map<Identity, Row> | null = null;
    let maxId = -Infinity;
    let hasHoles = from > 0;
    let routeable = routes !== null && key !== null;
    let base: number | undefined;
    let idBase: number | undefined;
    for (let index = from; index < length; index++) {
      if (!dense) {
        const present = index in array;
        if (pending !== next || disposed) return;
        if (!present) {
          hasHoles = true;
          continue;
        }
      }
      const item = array[index];
      if (pending !== next || disposed) return;
      const rowKey = key === null ? undefined : key(item, index);
      if (pending !== next || disposed) return;
      const identity: Identity = key === null ? `#${index}` : identityOf(rowKey, index);
      if (pending !== next || disposed) return;
      let duplicate = false;
      if (key !== null) {
        if (typeof identity === 'number' && identity > maxId) {
          maxId = identity;
        } else {
          if (map === null) {
            map = new Map();
            for (let j = 0; j < next.length; j++) {
              const existing = next[j]!;
              map.set(existing.identity, existing);
            }
          }
          duplicate = map.has(identity);
        }
      }
      const position = next.length;
      const row = makeRow(item, index, identity, rowKey, position, duplicate, stamp, reuse);
      if (row === null) return;
      next.push(row);
      if (map !== null && !duplicate) map.set(identity, row);
      if (routeable) {
        if (!isPrimitiveKey(rowKey) || duplicate || !stableKey(item, rowKey)) {
          routeable = false;
          base = undefined;
        } else {
          base = stepBase(base, rowKey, position);
        }
        if (pending !== next || disposed) return;
      }
      if (key !== null) idBase = stepBase(idBase, identity, position);
      if (view !== null && index + 1 < length && view.enough(row.entry.node)) break;
    }
    pending = null;
    identities = map;
    greatest = next.length === 0 ? -Infinity : maxId;
    keyBase = routeable ? base : undefined;
    identityBase = idBase;
    holes = hasHoles;
    rows = next;
    canRoute = routeable;
    settled = true;
    if (anchor !== null && next.length > 0) insertRows(next, 0, next.length - 1, anchor);
  }

  /**
   * Same-length fast path for closed lists (`trusted`) and pure non-closed lists (`reuse`):
   * handles in-place mutable item edits, immutable same-key item replacements, and no-op copies
   * without allocating ListPass or running placeRows.
   * Returns `true` if committed or superseded; `false` to fall back to general reconciliation.
   */
  function tryInPlace(
    array: readonly unknown[],
    previous: Row[],
    length: number,
    stamp: number,
    dense: boolean,
    reuse: ReuseRow | null,
    unedited: Unedited,
    record: UneditedRecord | null,
    predicate: ((item: unknown) => boolean) | null,
    startEpoch: number,
  ): boolean {
    const reuseNow = reuse !== null ? reuse.time() : -1;
    let dirty: number[] | null = null;
    let dirtyItems: unknown[] | null = null;
    for (let index = 0; index < length; index++) {
      if (!dense) {
        const present = index in array;
        if (pass !== stamp || disposed) return true;
        if (!present) return false;
      }
      const item = array[index];
      if (pass !== stamp || disposed) return true;
      const row = previous[index]!;
      if (Object.is(row.item, item)) {
        if (!canReuseKey(row, index, indexed)) return false;
        if (reuse !== null) {
          if (key !== null) {
            const k = checkSameKey(row, item, index, stamp, canRoute && row.time === reuseNow);
            if (k !== 1) return k === -1;
          }
          if (!(row.time === reuseNow && row.comp === null && writeEpoch() === startEpoch) && !reuseClean(row, item, reuse)) {
            if (pass !== stamp || disposed) return true;
            if (row.duplicate) return false;
            (dirty ??= []).push(index);
            (dirtyItems ??= []).push(item);
          }
        } else if (!itemKept(item, unedited, record, predicate, startEpoch)) {
          if (pass !== stamp || disposed) return true;
          if (row.duplicate) return false;
          (dirty ??= []).push(index);
          (dirtyItems ??= []).push(item);
        }
      } else {
        // Immutable replacement (`result[i] = { ...row, label }`): stays in place if its key matches.
        if (key === null || row.duplicate) return false;
        const k = checkSameKey(row, item, index, stamp);
        if (k !== 1) return k === -1;
        (dirty ??= []).push(index);
        (dirtyItems ??= []).push(item);
      }
    }
    if (dirty === null) {
      settled = true;
      return true;
    }
    if (reuse === null && key !== null) {
      for (let d = 0; d < dirty.length; d++) {
        const index = dirty[d]!;
        const row = previous[index]!;
        const nextItem = dirtyItems![d];
        // Immutable replacements already verified their key above; check mutated same-identity items.
        if (!Object.is(row.item, nextItem)) continue;
        const k = checkSameKey(row, nextItem, index, stamp);
        if (k !== 1) return k === -1;
      }
    }
    for (let d = 0; d < dirty.length; d++) {
      const index = dirty[d]!;
      const row = previous[index]!;
      const nextItem = dirtyItems![d];
      const epoch = writeEpoch();
      updateRow(row, nextItem, index, reuse);
      if (pass !== stamp || disposed) return true;
      if (writeEpoch() !== epoch) {
        for (let rest = index + 1; rest < length; rest++) {
          const nextRow = previous[rest]!;
          const restItem = array[rest];
          if (pass !== stamp || disposed) return true;
          const clean = Object.is(nextRow.item, restItem) && (reuse !== null
            ? reuseClean(nextRow, restItem, reuse)
            : itemKept(restItem, unedited, record, predicate, startEpoch));
          if (pass !== stamp || disposed) return true;
          if (!clean) {
            updateRow(nextRow, restItem, rest, reuse);
            if (pass !== stamp || disposed) return true;
          }
        }
        break;
      }
    }
    settled = true;
    return true;
  }

  /** Check whether a prefix/suffix row keeps the same untouched item and stable key. */
  function rowUnchanged(
    row: Row,
    item: unknown,
    idx: number,
    stamp: number,
    reuse: ReuseRow | null,
    reuseNow: number,
    unedited: Unedited,
    record: UneditedRecord | null,
    predicate: ((item: unknown) => boolean) | null,
    startEpoch: number,
  ): -1 | 0 | 1 {
    if (!Object.is(row.item, item) || row.duplicate || !canReuseKey(row, idx, indexed)) return 0;
    if (reuse !== null) {
      const k = checkSameKey(row, item, idx, stamp, canRoute && row.time === reuseNow);
      if (k !== 1) return k;
      if (!(row.time === reuseNow && row.comp === null && writeEpoch() === startEpoch) && !reuseClean(row, item, reuse)) {
        return pass !== stamp || disposed ? -1 : 0;
      }
    } else if (!itemKept(item, unedited, record, predicate, startEpoch)) {
      return pass !== stamp || disposed ? -1 : 0;
    }
    return pass !== stamp || disposed ? -1 : 1;
  }

  /**
   * Pure removal (common prefix + suffix) and pure insertion (common prefix + suffix with fresh
   * increasing numeric keys) on dense closed or pure non-closed lists without ListPass or placeRows.
   * Returns `true` if committed or superseded; `false` to fall back to general reconciliation.
   */
  function tryPrefixSuffix(
    array: readonly unknown[],
    previous: Row[],
    length: number,
    stamp: number,
    dense: boolean,
    reuse: ReuseRow | null,
    unedited: Unedited,
    record: UneditedRecord | null,
    predicate: ((item: unknown) => boolean) | null,
    startEpoch: number,
  ): boolean {
    const reuseNow = reuse !== null ? reuse.time() : -1;
    const minLen = length < previous.length ? length : previous.length;
    let prefix = 0;
    while (prefix < minLen) {
      if (!dense) {
        const present = prefix in array;
        if (pass !== stamp || disposed) return true;
        if (!present) break;
      }
      const item = array[prefix];
      if (pass !== stamp || disposed) return true;
      const ok = rowUnchanged(previous[prefix]!, item, prefix, stamp, reuse, reuseNow, unedited, record, predicate, startEpoch);
      if (ok === -1) return true;
      if (ok === 0) break;
      prefix++;
    }
    let suffix = 0;
    while (prefix + suffix < minLen) {
      const nextIdx = length - 1 - suffix;
      const prevIdx = previous.length - 1 - suffix;
      if (!dense) {
        const present = nextIdx in array;
        if (pass !== stamp || disposed) return true;
        if (!present) break;
      }
      const item = array[nextIdx];
      if (pass !== stamp || disposed) return true;
      const ok = rowUnchanged(previous[prevIdx]!, item, nextIdx, stamp, reuse, reuseNow, unedited, record, predicate, startEpoch);
      if (ok === -1) return true;
      if (ok === 0) break;
      suffix++;
    }

    if (length < previous.length && prefix + suffix === length) {
      // Pure removal of `previous[prefix .. previous.length - suffix - 1]`.
      const removeEnd = previous.length - suffix;
      for (let i = prefix; i < removeEnd; i++) {
        if (previous[i]!.duplicate) return false;
      }
      const removed = previous.slice(prefix, removeEnd);
      if (identities !== null) {
        for (let i = 0; i < removed.length; i++) identities.delete(removed[i]!.identity);
      }
      const next = new Array<Row>(length);
      for (let i = 0; i < prefix; i++) next[i] = previous[i]!;
      for (let i = 0; i < suffix; i++) {
        const row = previous[removeEnd + i]!;
        row.position = row.index = prefix + i;
        next[prefix + i] = row;
      }
      if (prefix === 0) {
        if (keyBase !== undefined) keyBase += removed.length;
        if (identityBase !== undefined) identityBase += removed.length;
      } else if (suffix > 0) {
        keyBase = identityBase = undefined;
      }
      rows = next;
      settled = true;
      removeRows(removed, next.length);
      return true;
    }

    if (length > previous.length && prefix + suffix === previous.length) {
      // Pure insertion of `array[prefix .. length - suffix - 1]` with fresh increasing numeric keys.
      const insertCount = length - previous.length;
      const insertKeys = new Array<number>(insertCount);
      const insertItems = new Array<unknown>(insertCount);
      let maxId = greatest;
      let routeableInsert = canRoute;
      for (let i = 0; i < insertCount; i++) {
        const index = prefix + i;
        if (!dense) {
          const present = index in array;
          if (pass !== stamp || disposed) return true;
          if (!present) return false;
        }
        const item = array[index];
        if (pass !== stamp || disposed) return true;
        const rowKey = key!(item, index);
        if (pass !== stamp || disposed) return true;
        if (typeof rowKey !== 'number' || !Number.isFinite(rowKey) || rowKey <= maxId) return false;
        if (routeableInsert && !stableKey(item, rowKey)) {
          if (pass !== stamp || disposed) return true;
          routeableInsert = false;
        }
        maxId = rowKey;
        insertKeys[i] = rowKey;
        insertItems[i] = item;
      }
      const inserted = new Array<Row>(insertCount);
      const createdPending: Row[] = [];
      const createEpoch = writeEpoch();
      pending = createdPending;
      for (let i = 0; i < insertCount; i++) {
        const index = prefix + i;
        const rowKey = insertKeys[i]!;
        const row = makeRow(insertItems[i], index, rowKey, rowKey, index, false, stamp, reuse);
        if (row === null) return true;
        inserted[i] = row;
        createdPending.push(row);
        identities?.set(rowKey, row);
      }
      pending = null;
      if (suffix > 0 && writeEpoch() !== createEpoch) {
        for (let i = 0; i < suffix; i++) {
          const row = previous[prefix + i]!;
          const clean = reuse !== null
            ? reuseClean(row, row.item, reuse)
            : itemKept(row.item, unedited, record, predicate, startEpoch);
          if (pass !== stamp || disposed) return true;
          if (!clean) {
            updateRow(row, row.item, prefix + insertCount + i, reuse);
            if (pass !== stamp || disposed) return true;
          }
        }
      }
      if (anchor !== null) {
        insertRows(inserted, 0, insertCount - 1, suffix === 0 ? anchor : previous[prefix]!.entry.node);
      }
      const next = new Array<Row>(length);
      for (let i = 0; i < prefix; i++) next[i] = previous[i]!;
      for (let i = 0; i < insertCount; i++) next[prefix + i] = inserted[i]!;
      for (let i = 0; i < suffix; i++) {
        const row = previous[prefix + i]!;
        row.position = row.index = prefix + insertCount + i;
        next[prefix + insertCount + i] = row;
      }
      greatest = maxId;
      if (suffix === 0) {
        for (let i = 0; i < insertCount; i++) {
          const pos = prefix + i;
          const k = insertKeys[i]!;
          keyBase = stepBase(keyBase, k, pos);
          identityBase = stepBase(identityBase, k, pos);
        }
      } else {
        keyBase = identityBase = undefined;
      }
      rows = next;
      canRoute = routeableInsert;
      settled = true;
      return true;
    }

    return false;
  }

  /** `dense`: a hole is an `undefined` item (`from`), not skipped (`map`). */
  function reconcile(array: readonly unknown[], unedited: Unedited, dense: boolean, isMore = false): void {
    recover();
    // Rows are current only after a pass that finished, with no routed value or
    // invalidation since: those need the rows evaluated even with the same items.
    const current = settled && !invalidated && !(routes?.some(routeChanged) ?? false);
    // Pure non-closed list (`ReuseRow`): reuse surviving rows whose item, mutation clock, and reads are unchanged.
    const reuse = typeof unedited === 'object' && unedited !== null && 'needs' in unedited ? unedited : null;
    if (reuse !== null) activeReuse = reuse;
    // Closed list: a row keeping an item no edit touched has nothing new to show.
    const trusted = current && reuse === null && unedited !== false;
    const record = trusted && typeof unedited === 'object' && unedited !== null ? unedited as UneditedRecord : null;
    const predicate = trusted && typeof unedited === 'function' ? unedited : null;
    const startEpoch = (trusted && unedited !== true) || reuse !== null ? writeEpoch() : 0;
    settled = false;
    invalidated = false;
    const previous = rows;
    const stamp = ++pass;
    let from = 0;
    let length = readListLength(array);
    if (pass !== stamp || disposed) return;
    if (view !== null) {
      if (!isMore) {
        const at = previous.length === 0 ? null : placeOfWindow(array, length);
        if (pass !== stamp || disposed) return;
        given = { array, unedited, dense, count: length };
        view.fit(length, at);
      }
      // The items around the window are left alone, as the holes of an array are.
      ({ from, to: length } = view);
    }

    if (length === 0 && fastClear(previous)) return;
    if (previous.length === 0 && length > 0) {
      mountFresh(array, from, length, dense, stamp, reuse);
      return;
    }
    /** Whether the window only grew, so that a row it had shows what it is to show. */
    const grew = isMore && current;
    if (!grew && from === 0 && !holes && previous.length > 0) {
      if (length === previous.length && (trusted || (current && reuse !== null))) {
        if (tryInPlace(array, previous, length, stamp, dense, reuse, unedited, record, predicate, startEpoch)) return;
      } else if ((trusted || (current && reuse !== null)) && key !== null) {
        if (tryPrefixSuffix(array, previous, length, stamp, dense, reuse, unedited, record, predicate, startEpoch)) return;
      }
    }

    const reuseNow = reuse !== null ? reuse.time() : -1;
    const next: Row[] = [];
    // Applied on commit: a pass that throws leaves the committed rows as they were.
    // A row's index is its position in `next` unless the array has holes.
    let indexes: number[] | null = null;
    const matches = new ListPass(previous, stamp, identities, greatest, identityBase);
    const created = matches.created;
    /** Matched rows whose key value changed, with the rows that replace them. */
    const replaced: [old: Row, row: Row][] = [];
    pending = created;
    let routeable = routes !== null && key !== null;
    for (let index = from; index < length; index++) {
      if (!dense) {
        const present = index in array;
        if (pending !== created || disposed) return;
        if (!present) continue;
      }
      if (indexes === null && index !== next.length) indexes = next.map((_, position) => position);
      if (grew) {
        const kept = previous[index - previous[0]!.index];
        if (kept !== undefined && kept.index === index) {
          matches.keep(kept);
          if (!canRoute) routeable = false;
          next.push(kept);
          indexes?.push(index);
          continue;
        }
      }
      const item = array[index];
      if (pending !== created || disposed) return;
      let row = matches.neighbor(1);
      // The next or previous row can sometimes skip both key and body.
      const keepDirect = key !== null && trusted && itemKept(item, unedited, record, predicate, startEpoch);
      if (pending !== created || disposed) return;
      if (keepDirect) {
        if (!directMatch(row, item, stamp)) {
          row = matches.neighbor(-1);
          if (!directMatch(row, item, stamp)) {
            row = matches.neighbor(2);
            if (!directMatch(row, item, stamp) && index < previous.length) row = previous[index];
          }
        }
        if (directMatch(row, item, stamp) && canReuseKey(row, index, indexed)) {
          matches.keep(row);
          if (routeable && !canRoute) routeable = false;
          next.push(row);
          indexes?.push(index);
          continue;
        }
      }
      const rowKey = key === null ? undefined : key(item, index);
      if (pending !== created || disposed) return;
      const samePrimitive = row !== undefined && row.key === rowKey
        && rowKey !== null && !isObjectOrFn(rowKey) && (rowKey !== undefined || row.index === index);
      const identity = samePrimitive ? row!.identity : identityOf(rowKey, index);
      if (pending !== created || disposed) return;
      row = matches.take(identity);
      let old: Row | undefined;
      if (row !== undefined && !Object.is(row.key, rowKey)) {
        old = row;
        row = undefined;
      }
      let skipStable = false;
      if (row === undefined) {
        const built = makeRow(item, index, identity, rowKey, -1, matches.duplicate, stamp, reuse);
        if (built === null) return;
        row = built;
        matches.add(row, old !== undefined);
        if (old !== undefined) replaced.push([old, row]);
      } else {
        matches.keep(row);
        let skip = false;
        const sameItem = Object.is(row.item, item);
        if (sameItem && (!indexed || row.index === index)) {
          if (trusted) skip = itemKept(item, unedited, record, predicate, startEpoch);
          else if (reuse !== null && current) skip = reuseClean(row, item, reuse);
          if (pending !== created || disposed) return;
        }
        skipStable = sameItem && canRoute && reuse !== null && row.time === reuseNow;
        if (!skip) {
          updateRow(row, item, index, reuse);
          if (pending !== created || disposed) return;
        }
      }
      if (routeable) {
        if (!isPrimitiveKey(rowKey) || row.duplicate || (!skipStable && !stableKey(item, rowKey))) routeable = false;
        if (pending !== created || disposed) return;
      }
      next.push(row);
      indexes?.push(index);
    }

    // Commit. Authored code runs again only in the removed rows' disposal.
    pending = null;
    const removed = matches.removed();
    const ordered = matches.ordered;
    identities = matches.identities;
    greatest = matches.greatest;
    const nothingStays = removed.length > 0 && removed.length === previous.length && replaced.length === 0;
    if (next.length === 0) greatest = -Infinity;
    for (const [, row] of replaced) identities?.set(row.identity, row);
    if (anchor !== null && !nothingStays && (!ordered || created.length > 0)) {
      placeRows(next, ordered, anchor, firstNode, insertRows, created.length);
    }
    if (!ordered || created.length > 0 || next.length !== previous.length || indexes !== null || holes) {
      let base: number | undefined;
      let idBase: number | undefined;
      for (let position = 0; position < next.length; position++) {
        const row = next[position]!;
        row.index = indexes === null ? position : indexes[position]!;
        row.position = position;
        if (routeable) base = stepBase(base, row.key, position);
        if (key !== null) idBase = stepBase(idBase, row.identity, position);
      }
      keyBase = base;
      identityBase = idBase;
    }
    holes = indexes !== null;
    rows = next;
    canRoute = routeable;
    settled = true;
    if (nothingStays) {
      try {
        removeRows(removed, 0);
      } finally {
        if (!disposed && next.length > 0 && anchor !== null) insertRows(next, 0, next.length - 1, anchor);
      }
      return;
    }
    if (removed.length > 0) removeRows(removed, next.length);
    for (const [old] of replaced) disposeAndDetach(old);
  }

  /** A run of new or moved rows goes in as one fragment, as the old list did. */
  function insertRows(next: readonly Row[], start: number, end: number, before: Node): void {
    const parent = anchor!.parentNode!;
    // In-place hydration: rows already sit contiguously right after `anchor`; moving only
    // `anchor` after the last row places all of them in one DOM operation without detaching.
    if (before === anchor && next[start]!.entry.node === before.nextSibling) {
      let contiguous = true;
      for (let index = start; index < end; index++) {
        if (next[index]!.entry.node.nextSibling !== next[index + 1]!.entry.node) {
          contiguous = false;
          break;
        }
      }
      if (contiguous) {
        parent.insertBefore(before, next[end]!.entry.node.nextSibling);
        return;
      }
    }
    if (start === end) {
      parent.insertBefore(next[start]!.entry.node, before);
      return;
    }
    const fragment = anchor!.ownerDocument.createDocumentFragment();
    for (let index = start; index <= end; index++) fragment.appendChild(next[index]!.entry.node);
    parent.insertBefore(fragment, before);
  }

  /** Leave rows mode the way a slot clears its rows: every row, in order. */
  function clearRows(): void {
    recover();
    const committed = rows;
    rows = [];
    identities = null;
    keyBase = undefined;
    identityBase = undefined;
    canRoute = false;
    if (committed.length > 0) removeRows(committed, 0);
  }

  // Lazily allocated when `watch()` is called for a leaf whose handler can mutate its props.
  // A list with a window has it for the rows made outside a pass (`more`).
  let versionKey: object | null = view === null ? null : {};
  let version = 0;
  const current = () => version;
  return {
    map(receiver, unedited = false) {
      if (disposed) return;
      if (versionKey !== null) trackRead(current, null, versionKey);

      let items: readonly unknown[];
      if (Array.isArray(receiver)) {
        items = receiver;
      } else {
        const collected: unknown[] = [];
        (receiver as { map(callback: (item: unknown) => void): unknown }).map((item) => { collected.push(item); });
        items = collected;
      }

      reconcile(items, unedited, false);
      if (!disposed) syncRoutes();
      // The site follows what every row reads now.
      endMoreReads();
      tellShown();
    },
    from(items, unedited = false) {
      if (disposed) return;
      if (versionKey !== null) trackRead(current, null, versionKey);
      reconcile(iteratedItems(items), unedited, true);
      if (!disposed) syncRoutes();
      // The site follows what every row reads now.
      endMoreReads();
      tellShown();
    },
    route(peek, version, key) {
      if (disposed) return;
      (routes ??= []).push({
        peek, version, key, value: undefined, seen: -1, ready: false,
        computation: key === undefined ? null : createComputation(owner.batch?.mark, owner.entity),
      });
    },
    watch() {
      if (!disposed && versionKey === null) versionKey = {};
    },
    changed() {
      if (disposed) return false;
      if (pending !== null) return true;
      return !canRoute && (routes?.some(routeChanged) ?? false);
    },
    refresh(computation) {
      if (disposed || !canRoute || pending !== null || routes === null) return;
      const stamp = pass;
      const refreshOne = (row: Row): boolean => {
        row.entry.update(row.item, row.index);
        if (row.time >= 0 && activeReuse !== null) row.time = activeReuse.time();
        if (disposed || pass !== stamp) {
          computation?.end(!disposed);
          return false;
        }
        return true;
      };
      if (routes.length === 1) {
        const route = routes[0]!;
        if (!routeChanged(route)) return;
        const next = route.peek();
        if (route.ready && route.value === next) {
          syncRoutes();
          return;
        }
        let first = findRoutedRow(route.value);
        let second = findRoutedRow(next);
        if (first === second) second = undefined;
        if (first === undefined) {
          first = second;
          second = undefined;
        } else if (second !== undefined && first.position > second.position) {
          const swap = first;
          first = second;
          second = swap;
        }
        if (first !== undefined) {
          computation?.begin(false);
          if (!refreshOne(first)) return;
          if (second !== undefined && !refreshOne(second)) return;
          computation?.end();
        }
        syncRoutes();
        return;
      }
      const changed = routes.filter(routeChanged);
      if (changed.length === 0) return;
      const affected = new Set<Row>();
      for (const route of changed) {
        const next = route.peek();
        if (route.ready && route.value === next) continue;
        const prevRow = findRoutedRow(route.value);
        const nextRow = findRoutedRow(next);
        if (prevRow !== undefined) affected.add(prevRow);
        if (nextRow !== undefined) affected.add(nextRow);
      }
      if (affected.size > 0) {
        computation?.begin(false);
        for (const row of [...affected].sort((left, right) => left.position - right.position)) {
          if (!refreshOne(row)) return;
        }
        computation?.end();
      }
      syncRoutes();
    },
    invalidate() {
      if (disposed) return;
      invalidated = true;
      version++;
      if (versionKey !== null) publishVersion(versionKey);
    },
    committed() {
      return rows;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      view?.end();
      endMoreReads();
      const subscriptions = routes;
      routes = null;
      // A row's disposal can throw. Release subscriptions before authored work.
      for (const route of subscriptions ?? []) route.computation?.dispose();
      clearRows();
    },
  };
}

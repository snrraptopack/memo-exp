/** Stored JSX carries captured inputs for one compiled DOM binding program. */
import { getActiveEnvironment, type Entity } from './kernel';
import type { ServerView, ViewTemplate } from './view';
import type { BuildFrame } from './build-scope';
import type { FlatProgram, TextProgram } from './text-view';
import type { CondBranchFactory } from './cond';
import { joinText, setTextData } from './setters';
import type { createWriteBatch } from './write-batch';
import { readListLength, type RowOperations } from './list-values';
import { placeRows } from './list-order';
import { createRetainedListIndex, identityOf, type Identity, type RetainedListIndex } from './list-index';
import { peekVerified, takeVerified } from './list-map';
import { RenderValue, type CapturedRender } from './render-capture';
import { buildInScope, reserveCreationScope, type CreationScope } from './creation-scope';
import type { MountedPage } from './content-region';
import { isRenderablePage, mountPage } from './page-bridge';
import {
  beginDeferredRemoval, disposeBeforeRemoving, flushDeferredRemovals, leaveInUse, nextStaying,
  removeNode, removeOwnedNode, removeUnlessEnclosed, staysToLeave, takeDeferredRemovals,
} from './leave-bridge';
import { createComputation } from './computation';
import { openListWindow, type ListWindow, type RowGap } from './list-window';
import { pageKeeper } from './page-keeper';

export interface RenderOwner {
  readonly id: string;
  readonly entity: Entity | undefined;
  readonly batch: ReturnType<typeof createWriteBatch> | null;
  readonly namespace?: 'html' | 'svg';
}
export interface RenderEntry {
  readonly nodes: readonly Node[];
  update(values: readonly unknown[]): void;
  dispose(): void;
}
export interface RenderProgram {
  mount(values: readonly unknown[], owner: RenderOwner): RenderEntry;
  /** True when `mount()` always returns one fixed boundary node (or a root conditional owning its anchors). */
  readonly bounded?: boolean;
  /** A server program's row as its values, when its sites allow (`PrintedProgram`). */
  readonly print?: PrintedProgram;
  /** A server program's printer for a page written as text (`text-view.ts`). */
  readonly text?: TextProgram;
  /** The same for markup that keeps nothing, printed from its values (`FlatProgram`). */
  readonly flat?: FlatProgram;
  /** The component a component call mounts, and the tag a host element's does (`components.ts`). */
  readonly component?: Function;
  readonly host?: string;
  /** The attributes and children of `host`, where its values are not a props object. */
  readonly attributes?: (values: readonly unknown[]) => Record<string, unknown>;
  /** An ordinary function a tag turned out to name, which returns what it shows. */
  readonly native?: Function;
  /** A `<head>` block: adds what holds its tags to the page's blocks, and gives what takes it away (`head.ts`). */
  readonly head?: (holder: { elements(): Element[] }, owner: RenderOwner) => () => void;
  /** Content shown once it is whole (`Group`, `suspend`; `data/src/source-presentation.ts`). */
  readonly suspends?: SuspendedContent;
}

/**
 * What a page written as text needs to show suspended content (`SuspendEntry`, `text-view.ts`). Its
 * value is the content's reader, its policy, and the inputs a crashed content is made again for.
 */
export interface SuspendedContent {
  readonly site: string;
  /** Numbers the regions and what they show, for their ids. */
  readonly next: () => number;
  readonly pending: (pending: unknown) => unknown;
  /** Makes `id` own the sources the content's own markup makes. */
  readonly own: (frame: BuildFrame, id: string) => void;
}

/**
 * A stateless server program printed from its values (`wiki5/design.md`, item 3): its view template,
 * the sites that must hold primitives, and the mount's writes into a view (`compiler`,
 * `emitPrintedFill`). A server's region keeps the values and fills a view with them when it prints
 * (`view-region.ts`), so the row is no instance: no slots, no closures, nothing to dispose.
 */
export interface PrintedProgram {
  readonly template: ViewTemplate;
  readonly values: readonly number[];
  fill(values: readonly unknown[], view: ServerView): void;
  /**
   * The row's HTML from its values, with no view (`compiler`, `emitPrintedWriter`), where its
   * template and sites allow: `statics` is the template's constant HTML between `cuts`, the holes
   * it writes, as the server's view of the template gives it, which checks them; `text` prints a
   * text site's value as its hole would print it (`textValue`, escaped); `element(k)` is a fresh
   * record for hole `k`, which the mount's setters write.
   */
  readonly cuts?: readonly number[];
  write?(
    values: readonly unknown[],
    statics: readonly string[],
    text: (value: unknown) => string,
    element: (k: number) => PrintedElement,
    markers: boolean,
    classTag?: (k: number, value: unknown, nextStatic: number, attrName?: string) => string,
    offset?: number,
  ): string;
}

/** A server's element record, as a printed row's writer uses it (`server/src/element-record.ts`). */
export interface PrintedElement extends Element {
  openTag(markers: boolean): string;
}

interface Presentation {
  readonly shown: unknown;
  readonly retain: boolean;
}

/** A pending or error policy's value, which a slot shows as presentation (`createPresentationValue`). */
class StoredPresentation {
  readonly #presentation: Presentation;

  constructor(presentation: Presentation) {
    this.#presentation = presentation;
  }

  static of(value: object): Presentation | undefined {
    return #presentation in value ? value.#presentation : undefined;
  }
}

/**
 * A pending/error policy is presentation, not a new committed value for this slot. The policy
 * runs now, in the site that asked for it, as a render value's inputs do: what it reads (an
 * inline `pending={() => <i>{label}</i>}` reading the component's state) is that site's input,
 * so a write shows the policy again. Run later, by the slot, its reads would reach no computation.
 */
export function createPresentationValue(show: () => unknown, retain = false): object {
  return new StoredPresentation({ shown: show(), retain });
}

/** Creating JSX evaluates its inputs now; DOM is owned independently by each slot. */
export function createRenderValue(program: RenderProgram, values: readonly unknown[], key?: unknown, bounded = program.bounded === true): object {
  return new RenderValue({ program, values, key, bounded, verifiedAt: undefined });
}

/** Select the key from captures that have already evaluated in source order. */
export function createKeyedRenderValue(program: RenderProgram, values: readonly unknown[], keyIndex: number, bounded = program.bounded === true): object {
  return createRenderValue(program, values, values[keyIndex], bounded);
}

/**
 * What a text site shows, every value the slot below would turn into text already turned
 * (`compiler/src/core/resolve/conversions.ts`). The slot writes after the site's computation ends,
 * and converting an object there would run its own `toString` unseen: `{box}` with
 * `box = { toString: () => String(count) }` would never show another `count`. Converting it here,
 * inside the computation, shows the same text and reports what the conversion read.
 *
 * It mirrors the slot's `show`: markup, a presentation and a server page are kept; an array is
 * shown item by item, so it becomes a copy of its items, each read once and converted; anything
 * else becomes `String(value)`, once. An array inside itself is left to the slot as it is.
 */
export function convertShown(value: unknown): unknown {
  return convertShownIn(value, null);
}

function convertShownIn(value: unknown, open: Set<unknown[]> | null): unknown {
  if (typeof value !== 'function' && (typeof value !== 'object' || value === null)) return value;
  if (Array.isArray(value)) {
    if (open?.has(value) === true) return value;
    (open ??= new Set()).add(value);
    // Each item is read once, here, and the slot shows the copy: an index getter or a proxy's trap
    // runs inside the computation, and the slot never reads the array again.
    const shown: unknown[] = [];
    const length = value.length;
    for (let index = 0; index < length; index++) shown.push(convertShownIn(value[index], open));
    open.delete(value);
    return shown;
  }
  if (RenderValue.read(value) !== undefined || StoredPresentation.of(value) !== undefined) return value;
  return isRenderablePage(value) ? value : String(value);
}

function capturedOf(value: unknown): CapturedRender | undefined {
  return value !== null && typeof value === 'object' ? RenderValue.read(value) : undefined;
}

/**
 * The stored JSX value `value` holds: its program, values and key. Shared by a browser's slot and a
 * server's region (`view-region.ts`), so both decide alike what a value shows.
 */
export { capturedOf as capturedRender };

/** The presentation `value` is (`createPresentationValue`), or undefined for any other value. */
export function presentationOf(value: unknown): Presentation | undefined {
  return value !== null && typeof value === 'object' ? StoredPresentation.of(value) : undefined;
}

export function renderNamespace(parent: Node, namespace: 'html' | 'svg' = 'html'): 'html' | 'svg' {
  // A detached fragment has no element from which to infer its namespace.
  if (parent.nodeType !== 1) {
    return namespace;
  }

  const element = parent as Element;
  const isSvg = element.namespaceURI === 'http://www.w3.org/2000/svg';
  return isSvg && element.localName !== 'foreignObject' ? 'svg' : 'html';
}

export interface ValueSlot {
  write(value: unknown): void;
  first(): Node;
  moveBefore(reference: Node): void;
  dispose(): void;
  remove(): void;
  /** Offer what it shows to the renderer's keeper, before it is removed (`page-keeper.ts`). */
  handToKeeper?(): void;
}

/**
 * What a compiled text site holds after disposal when it never needed a slot.
 * Sites create their slot on the first value other than a primitive; a write
 * after disposal is then ignored, as a disposed slot ignores it.
 */
export const disposedValueSlot: ValueSlot = Object.freeze({
  write() {},
  first(): Node {
    throw new Error('[auwla] a disposed value slot has no nodes');
  },
  moveBefore() {},
  dispose() {},
  remove() {},
});

/** Dispose a site's slot, if it made one; the result is what the site holds from now on. */
export function disposeSlot(slot: ValueSlot | null): ValueSlot {
  slot?.dispose();
  return disposedValueSlot;
}

/**
 * Adjacent children sharing one text node (`compiler/src/optimize/text-fusion.ts`).
 * While every part is text they are one string. The first part that is an object
 * expands the node into one value slot per part, for good: returned as `fused`.
 */
export function fuseText(
  fused: readonly ValueSlot[] | null,
  text: Text,
  parts: readonly unknown[],
  owner: RenderOwner,
): readonly ValueSlot[] | null {
  if (fused === null) {
    if (!parts.some((part) => part !== null && typeof part === 'object')) {
      setTextData(text, joinText(parts));
      return null;
    }
    fused = expandFused(text, parts.length, owner);
  }
  fused.forEach((slot, index) => slot.write(parts[index]));
  return fused;
}

function expandFused(text: Text, count: number, owner: RenderOwner): readonly ValueSlot[] {
  const parent = text.parentNode!;
  const after = text.nextSibling;
  text.data = '';

  const slots = [createIndexedValueSlot(text, owner)];
  for (let index = 1; index < count; index++) {
    const anchor = text.ownerDocument.createTextNode('');
    parent.insertBefore(anchor, after);
    slots.push(createIndexedValueSlot(anchor, owner));
  }
  return slots;
}

const noSlots: readonly ValueSlot[] = Object.freeze([]);

/** Dispose an expanded site; it writes nothing from now on. */
export function disposeFused(fused: readonly ValueSlot[] | null): readonly ValueSlot[] {
  fused?.forEach((slot) => slot.dispose());
  return noSlots;
}

/** Stable component boundaries need no additional value slot. A row
 * whose next value needs a range can still acquire one at that position. */
interface Row {
  readonly identity: Identity;
  slot: ValueSlot | null;
  text: Text | null;
  entry: RenderEntry | null;
  value: unknown;
}

function rowStart(row: Row): Node | null {
  return row.slot !== null ? row.slot.first() : row.entry?.nodes[0] ?? null;
}

function firstNode(entry: { row: Row }): Node | null {
  return rowStart(entry.row);
}

function hasNewAnchor(created: readonly { row: Row }[]): boolean {
  for (let i = 0; i < created.length; i++) {
    if (created[i]!.row.slot !== null) return true;
  }
  return false;
}

/** The nodes a conditional returned at mount include its original branch.
 * Only the two endpoints survive a switch. Move everything live between them. */
function moveRange(first: Node, last: Node, before: Node): void {
  const parent = before.parentNode!;
  let node: Node | null = first;
  while (node !== null) {
    const next: Node | null = node === last ? null : node.nextSibling;
    parent.insertBefore(node, before);
    node = next;
  }
}

function insertRanges(entries: readonly { row: Row }[], start: number, end: number, before: Node): void {
  for (let i = start; i <= end; i++) {
    const row = entries[i]!.row;
    if (row.slot !== null) {
      if (nextStaying(row.text!) !== before) row.slot.moveBefore(before);
    } else if (row.entry !== null) {
      const nodes = row.entry.nodes;
      const last = nodes[nodes.length - 1]!;
      if (nextStaying(last) !== before) moveRange(nodes[0]!, last, before);
    }
  }
}

/** Mount what a slot or a list at `place` shows. A renderer that keeps pages may have it already. */
function mountShown(captured: CapturedRender, owner: RenderOwner, place: Text): RenderEntry {
  return pageKeeper === null
    ? captured.program.mount(captured.values, owner)
    : pageKeeper.mount(captured, owner, place);
}

function removeRow(row: Row, listEnd: Text): void {
  if (row.slot !== null) {
    row.slot.handToKeeper?.();
    row.slot.remove();
    return;
  }
  const entry = row.entry;
  if (entry === null) return;
  row.entry = null;
  row.value = undefined;
  if (pageKeeper !== null && pageKeeper.keep(entry, nodesFrom(entry.nodes[0], entry.nodes.at(-1)))) return;
  removeBounded(entry, listEnd);
}

/** The nodes from `first` to `last` as they are now: a component may have changed what is between them. */
function nodesFrom(first: Node | undefined, last: Node | undefined): Node[] {
  const nodes: Node[] = [];
  for (let node: Node | null = first ?? null; node !== null; node = node === last ? null : node.nextSibling) nodes.push(node);
  return nodes;
}

function removeBounded(entry: RenderEntry, end: Text): void {
  if (entry.nodes.length !== 1) {
    // A root conditional removes its own live range, including both anchors.
    entry.dispose();
    return;
  }
  const node = entry.nodes[0]!;
  if (!leaveInUse()) {
    // Zero-closure / zero-array fast path for single-node bounded disposal without `leave`.
    const own = beginDeferredRemoval(node);
    try {
      entry.dispose();
    } finally {
      if (own) {
        const waiting = takeDeferredRemovals();
        try {
          removeOwnedNode(end, node);
        } finally {
          flushDeferredRemovals(waiting);
        }
      } else {
        removeUnlessEnclosed(node, () => removeOwnedNode(end, node));
      }
    }
    return;
  }
  disposeBeforeRemoving(entry.nodes, () => entry.dispose(), () => {
    removeUnlessEnclosed(node, () => removeOwnedNode(end, node));
  });
}

/**
 * A row keeps its DOM while its identity stays: the element's `key` when it has
 * one, its position otherwise, as the reference matches children
 * (`wiki/compiler/conditionals-and-lists.md`, "Lists").
 */
export function rowIdentity(item: unknown, index: number): Identity {
  return identityOf(capturedOf(item)?.key, index);
}

/**
 * Shows any child value at `text`, its end anchor: text, one stored JSX value,
 * or an array as a list of rows. Content other than text sits between an
 * opening comment and `text`, so the whole range can be moved or removed.
 */
export function createValueSlot(text: Text, owner: RenderOwner): ValueSlot {
  return createSlot(text, owner, false);
}

/**
 * A conditional's branch that shows a value, not markup: the `null` of an `if` without `else`, or
 * the text of `cond ? <b /> : text` (`compiler/src/core/emit/sites.ts`, `emitBranch`). Every
 * such branch is this one, so it ships once here instead of once per site. `read` gives the
 * value now; each build of the branch makes its own slot. The owner's parts come one by one, and
 * the owner is made only when the branch is built, as the copy each site had did: a branch that
 * never shows costs no object.
 */
export function valueBranch(
  document: Document,
  id: string,
  batch: RenderOwner['batch'],
  entity: RenderOwner['entity'],
  namespace: RenderOwner['namespace'],
  read: () => unknown,
): CondBranchFactory {
  return () => {
    const text = document.createTextNode('');
    let slot: ValueSlot | null = null;
    let owner: RenderOwner | null = null;
    let current = read();
    let root: Node = text;
    if (current !== null && typeof current === 'object') {
      const fragment = document.createDocumentFragment();
      fragment.appendChild(text);
      root = fragment;
      owner = { id, batch, entity, namespace };
      slot = childSlot(null, text, current, owner, false);
      slot?.write(current);
    } else {
      childSlot(null, text, current, owner as unknown as RenderOwner, false);
    }
    return {
      nodes: [root],
      update() {
        const next = read();
        if (slot === null && next === current && (next === null || typeof next !== 'object')) return;
        current = next;
        if (slot === null && (next === null || typeof next !== 'object')) {
          setTextData(text, next);
          return;
        }
        if (owner === null) owner = { id, batch, entity, namespace };
        (slot = childSlot(slot, text, next, owner, false))?.write(next);
      },
      dispose() {
        slot = disposeSlot(slot);
      },
    };
  };
}

/**
 * A route region showing a component, `<Page route="/p" />` (`compiler/src/optimize/route-regions.ts`):
 * a value site whose only input is what `read` collects, the router's match. Every such region
 * is this one, so its computation, slot and update ship once here, not once per route
 * (`compiler/src/core/emit/sites.ts`, `isRouteSlot`). It runs what the general site runs, in the
 * same order: collect the first value, write it, and on update read again only when the
 * collected inputs changed, writing only a different value. `eager`: a source view's slot exists
 * from the first write; otherwise the first object makes it, as `childSlot` does.
 */
export function routeSlot(text: Text, owner: RenderOwner, eager: boolean, read: () => unknown): { update(): void; dispose(): void } {
  let slot: ValueSlot | null = null;
  return routeWrites(owner, read, (next) => {
    if (eager) (slot ??= createValueSlot(text, owner)).write(next);
    else (slot = childSlot(slot, text, next, owner, false))?.write(next);
  }, () => {
    slot = disposeSlot(slot);
  });
}

/**
 * What a route region does with the router's match, whatever writes it (`routeSlot`, and a server
 * view's `viewRouteSlot`): collect the first value and write it; on update read again only when
 * the collected inputs changed, and write only a different value.
 */
export function routeWrites(
  owner: RenderOwner,
  read: () => unknown,
  write: (value: unknown) => void,
  release: () => void,
): { update(): void; dispose(): void } {
  const computation = createComputation(owner.batch!.mark, owner.entity);
  computation.begin();
  let value = read();
  computation.end();
  write(value);
  return {
    update() {
      if (!computation.changed()) return;
      computation.begin();
      const next = read();
      computation.end();
      if (next !== value) {
        write(next);
        value = next;
      }
    },
    dispose() {
      computation.dispose();
      release();
    },
  };
}

/**
 * A run of route regions side by side (`compiler/src/core/emit/route-runs.ts`): a `routeSlot`
 * for each row, whose placeholder is the next sibling of the one before. Every placeholder is
 * reached before any slot writes, since a value expands beside its text. The rows are read,
 * updated and disposed in order, as one slot after another would be, and `release` runs before
 * its slot's disposal, as a region's own disposal did.
 */
export function routeSlots<Row>(
  first: Text,
  owner: RenderOwner,
  eager: boolean,
  rows: readonly Row[],
  read: (row: Row, index: number) => unknown,
  release?: (row: Row, index: number) => void,
): { update(): void; dispose(): void } {
  let text = first;
  const texts = rows.map(() => [text, text = text.nextSibling as Text][0]!);
  const slots = texts.map((at, index) => routeSlot(at, owner, eager, () => read(rows[index]!, index)));
  return {
    update: () => slots.forEach((slot) => slot.update()),
    dispose: () => slots.forEach((slot, index) => {
      release?.(rows[index]!, index);
      slot.dispose();
    }),
  };
}

/** Same child semantics, with a retained private index for array rows. */
export function createIndexedValueSlot(text: Text, owner: RenderOwner): ValueSlot {
  return createSlot(text, owner, true);
}

/**
 * The compiler's child site that the syntax does not prove primitive. Until a
 * value is an object (stored JSX, an array) it is text, written here exactly as
 * a new slot writes such a value, and the result is null. Otherwise the result
 * is the site's slot, created by the first object and kept, for the caller to
 * write: `(slot = childSlot(slot, …))?.write(value)` stores a new slot before
 * its first write can throw, so disposal still reaches it. A disposed site
 * holds `disposedValueSlot`, which ignores writes.
 */
export function childSlot(
  slot: ValueSlot | null,
  text: Text,
  value: unknown,
  owner: RenderOwner,
  indexed: boolean,
): ValueSlot | null {
  // The site's number is taken at its first write, which every render makes at mount, so the
  // slot an object makes later still numbers its content where the browser does (`adoption.ts`).
  if (slot !== null) return slot;
  if (value === null || typeof value !== 'object') {
    const creations = getActiveEnvironment().creations;
    if (creations !== undefined) {
      if (creations.take !== undefined) {
        // Browser adoption: a primitive slot has no server children to adopt, so advance the
        // counter without allocating a ReservedScope or inserting into siteScopes.
        if (creations.skip !== undefined) creations.skip(1);
        else creations.next();
      } else if (!anySiteScope || !siteScopes.has(text)) {
        const scope = reserveCreationScope();
        if (scope !== undefined) {
          anySiteScope = true;
          siteScopes.set(text, scope);
        }
      }
    }
    setTextData(text, value);
    return null;
  }
  let scope = anySiteScope ? siteScopes.get(text) : undefined;
  if (scope === undefined) {
    scope = reserveCreationScope();
    if (scope !== undefined) {
      anySiteScope = true;
      siteScopes.set(text, scope);
    }
  }
  return createSlot(text, owner, indexed, scope);
}
let anySiteScope = false;
const siteScopes = new WeakMap<Text, CreationScope>();

/**
 * `place` tells the slot from another where a renderer keeps pages (`page-keeper.ts`): its own text, or, for
 * a row, the text that ends the list, as the row's slot goes with the row.
 */
function createSlot(
  text: Text, owner: RenderOwner, indexed: boolean, scope = reserveCreationScope(), place = text,
): ValueSlot {
  /** Rows made so far: each row's slot is numbered under this one by the order it was made. */
  let rowsMade = 0;
  let currentProgram: RenderProgram | null = null;
  let currentKey: unknown;
  /** The stored JSX value last written through `writeProgram`. */
  let currentValue: unknown;
  let entry: RenderEntry | null = null;
  let rows: Row[] | null = null;
  let rowsUniqueBounded = false;
  let rowIndex: RetainedListIndex<Row> | null = null;
  let rowOperations: RowOperations<Row> | null = null;
  /** Which rows exist, where the renderer says so (`list-window.ts`), and what the rows show, for the ones made later. */
  let view: ListWindow | null = null;
  let rowValues: readonly unknown[] = [];
  let revision = 0;
  let openingAnchor: Comment | null = null;
  /** Server page content shown here (`content-region.ts`, `mountPage`). */
  let page: MountedPage | null = null;
  let disposed = false;
  let hasReadyValue = false;
  let lastReadyValue: unknown;

  function clear(): void {
    rowIndex?.clear();
    rowIndex = null;
    rowOperations = null;
    view?.end();
    view = null;
    rowValues = [];
    const retired = entry;
    const retiredPage = page;
    const retiredRows = rows;
    entry = null;
    page = null;
    rows = null;
    rowsUniqueBounded = false;
    currentProgram = null;
    currentKey = undefined;
    currentValue = undefined;
    if (retired !== null && openingAnchor === null) {
      removeBounded(retired, text);
      return;
    }
    // What is disposed here has its nodes removed right after, so what it holds leaves with them
    // (`leave.ts`, `disposeBeforeRemoving`); inside a node an enclosing region removes whole, this
    // range leaves with that node too.
    const dispose = () => {
      retired?.dispose();
      retiredPage?.dispose();
      if (retiredRows !== null) {
        for (const row of retiredRows) {
          if (row.slot !== null) row.slot.dispose();
          else row.entry?.dispose();
        }
      }
    };
    // Only the transition runtime needs a snapshot before disposal. Cleanup
    // can change the contents, so the removal itself always uses live bounds.
    const roots = leaveInUse() ? range() : [text];
    // Nested regions may replace their roots. Remove the live range between anchors rather than
    // relying on the nodes returned by the original mount. Inside a node an enclosing region
    // removes whole, the range leaves with it, unless a cleanup or that region's removal moves it
    // out first: decided once that region has removed its nodes (`removeUnlessEnclosed`).
    const opening = openingAnchor;
    openingAnchor = null;
    const remove = opening === null ? undefined : () => removeUnlessEnclosed(text, () => {
      // All row cleanups have run. Check both ends again in case one added
      // a sibling or enabled a transition. Keep the site's closing text node.
      if (retiredRows !== null && retiredRows.length > 1 && !leaveInUse()) {
        const parent = text.parentElement;
        if (parent !== null && parent.firstChild === opening && parent.lastChild === text) {
          parent.replaceChildren(text);
          return;
        }
      }
      let node = opening.nextSibling;
      while (node !== null && node !== text) {
        const next = node.nextSibling;
        // An element with `leave` stays until it has left (`leave.ts`), outside this range.
        removeNode(node.parentNode!, node);
        node = next;
      }
      opening.remove();
    });
    if (retired !== null || retiredPage !== null || retiredRows !== null) disposeBeforeRemoving(roots, dispose, remove);
    else remove?.();
  }

  /** The nodes between the anchors, which `clear` removes. */
  function range(): Node[] {
    const nodes: Node[] = [];
    if (openingAnchor === null) return nodes;
    for (let node = openingAnchor.nextSibling; node !== null && node !== text; node = node.nextSibling) nodes.push(node);
    return nodes;
  }

  function open(label: string): void {
    setTextData(text, '');
    openingAnchor = text.ownerDocument.createComment(label);
    text.parentNode!.insertBefore(openingAnchor, text);
  }

  /** Offer the component shown now to the keeper. When it takes it, `clear` finds nothing left to end. */
  function handToKeeper(): void {
    if (pageKeeper === null || entry === null) return;
    const nodes = openingAnchor === null ? nodesFrom(entry.nodes[0], entry.nodes.at(-1)) : range();
    if (pageKeeper.keep(entry, nodes)) entry = null;
  }

  function writeProgram(captured: CapturedRender): void {
    // Re-evaluating one JSX expression changes its captures, not its DOM
    // identity. Each consuming slot still owns a separate mounted entry. A
    // changed key is a new identity, so it mounts again.
    if (currentProgram === captured.program && Object.is(currentKey, captured.key) && entry !== null) {
      entry.update(captured.values);
      return;
    }

    // A renderer may keep the page that is left (`page-keeper.ts`). A browser has no keeper.
    handToKeeper();
    clear();
    if (indexed && scope === undefined && captured.bounded) setTextData(text, '');
    else open('aw:value');
    const parent = text.parentNode!;
    const namespace = renderNamespace(parent, owner.namespace);
    const mountOwner = namespace === owner.namespace ? owner : { ...owner, namespace };
    entry = scope === undefined
      ? mountShown(captured, mountOwner, place)
      : buildInScope(scope, 'v', () => captured.program.mount(captured.values, mountOwner));
    currentProgram = captured.program;
    currentKey = captured.key;

    for (const node of entry.nodes) {
      parent.insertBefore(node, text);
    }
  }

  /** Whether the renderer's window leaves out the row at `index`, which was never made and can wait. */
  function waits(row: Row, index: number, value: unknown): boolean {
    return view !== null && row.slot === null && row.entry === null && (index < view.from || index >= view.to)
      && capturedOf(value)?.bounded === true;
  }

  /** Make the rows that the window has come to have. The others show what they are to show already. */
  function more(): void {
    if (rows === null) return;
    mountRows(rows, rowValues, revision, true);
    tellShown();
  }

  function tellShown(): void {
    if (view === null || rows === null) return;
    const gaps: RowGap[] = [];
    let first: Node | null = null;
    let from = 0;
    for (let i = 0; i <= rows.length; i++) {
      const row = rows[i];
      if (row !== undefined && row.slot === null && row.entry === null) continue;
      const start = row === undefined ? null : rowStart(row);
      if (i > from) gaps.push({ from, count: i - from, before: start });
      if (first === null && i >= view.from) first = start;
      from = i + 1;
    }
    view.shown(first, gaps);
  }

  /** Where the window begins among `next`: one of the rows that it began, had half way or ended with is there still. */
  function placeOfWindow(next: readonly Row[]): number | null {
    const { from, to } = view!;
    if (rows!.length === 0) return null;
    for (const index of [from, (from + to) >> 1, to - 1]) {
      const at = rows![index] === undefined ? -1 : next.indexOf(rows![index]!);
      if (at !== -1) return Math.max(0, at - (index - from));
    }
    return -1;
  }

  /** `onlyNew`: the rows made before are left as they are. */
  function mountRows(target: Row[], values: readonly unknown[], writing: number, onlyNew = false): void {
    // Mount in source order after all keys and removals. A contiguous run
    // of empty rows shares one insertion point. An interrupted mount can
    // leave such rows anywhere, including among otherwise retained rows.
    let boundary = -1;
    let before: Node = text;
    let destination: RenderOwner | undefined;
    // The new ones are all in the window, which is short beside a long list.
    const end = onlyNew ? Math.min(target.length, view!.to) : target.length;
    for (let i = onlyNew ? view!.from : 0; i < end && writing === revision; i++) {
      const row = target[i]!;
      const value = values[i];
      if (onlyNew && (row.slot !== null || row.entry !== null)) continue;
      if (waits(row, i, value)) continue;
      if (row.slot !== null) {
        row.slot.write(value);
        continue;
      }
      const captured = capturedOf(value);
      if (row.entry !== null) {
        if (value === row.value && takeVerified(value as object, captured)) continue;
        const old = capturedOf(row.value)!;
        if (old.program === captured?.program && Object.is(old.key, captured.key)) {
          row.entry.update(captured.values);
          if (writing !== revision) return;
          row.value = value;
          continue;
        }
        removeRow(row, text);
        if (writing !== revision) return;
      }
      if (boundary <= i) {
        boundary = i + 1;
        while (boundary < target.length && rowStart(target[boundary]!) === null) boundary++;
        before = boundary < target.length ? rowStart(target[boundary]!)! : text;
      }
      const parent = text.parentNode!;
      if (!captured?.bounded) {
        const anchor = text.ownerDocument.createTextNode('');
        parent.insertBefore(anchor, before);
        row.text = anchor;
        row.slot = createSlot(anchor, owner, indexed, undefined, place);
        row.slot.write(value);
        continue;
      }
      if (destination === undefined) {
        const namespace = renderNamespace(parent, owner.namespace);
        destination = namespace === owner.namespace ? owner : { ...owner, namespace };
      }
      const mounted = mountShown(captured, destination, place);
      if (writing !== revision) {
        mounted.dispose();
        return;
      }
      row.entry = mounted;
      row.value = value;
      for (const node of mounted.nodes) parent.insertBefore(node, before);
      // The first rows of a list that was empty until now: the window ends where there are enough (`waits`).
      view?.enough(mounted.nodes[0] ?? text);
    }
  }

  function tryFastWriteList(items: readonly unknown[], writing: number): boolean {
    // Where the renderer says which rows exist (`view`), some of them were never made.
    if (!rowsUniqueBounded || view !== null || rows === null || rows.length === 0) return false;
    const previous = rows;
    const prevLen = previous.length;
    const length = readListLength(items);
    if (writing !== revision) return true;
    if (length === 0) return false;

    if (length === prevLen) {
      // Same-length in-place fast path: skip verified rows and update changed ones
      // directly without building RetainedListIndex / ListPass / mountRows arrays.
      let dirty: { index: number; item: unknown; captured: CapturedRender }[] | null = null;
      let verifiedIndices: number[] | null = null;
      let verifiedCaptures: CapturedRender[] | null = null;
      for (let i = 0; i < length; i++) {
        if (!(i in items)) return writing !== revision;
        if (writing !== revision) return true;
        const item = items[i];
        if (writing !== revision) return true;
        const row = previous[i]!;
        const captured = capturedOf(item);
        if (captured === undefined || !captured.bounded) return false;
        if (item === row.value && peekVerified(item as object, captured)) {
          if (verifiedIndices === null) {
            verifiedIndices = [];
            verifiedCaptures = [];
          }
          verifiedIndices.push(i);
          verifiedCaptures!.push(captured);
          continue;
        }
        const identity = identityOf(captured.key, i);
        if (writing !== revision) return true;
        if (identity !== row.identity) return false;
        const old = capturedOf(row.value)!;
        if (old.program !== captured.program || !Object.is(old.key, captured.key)) return false;
        (dirty ??= []).push({ index: i, item, captured });
      }
      if (verifiedIndices !== null) {
        for (let k = 0; k < verifiedIndices.length; k++) {
          takeVerified(previous[verifiedIndices[k]!]!.value as object, verifiedCaptures![k]);
        }
      }
      if (dirty !== null) {
        for (let k = 0; k < dirty.length && writing === revision; k++) {
          const entry = dirty[k]!;
          const row = previous[entry.index]!;
          row.entry!.update(entry.captured.values);
          if (writing !== revision) return true;
          row.value = entry.item;
        }
      }
      return true;
    }

    // Pure removal / pure insertion fast path via verified unchanged prefix + suffix.
    const minLen = length < prevLen ? length : prevLen;
    let prefix = 0;
    while (prefix < minLen) {
      if (!(prefix in items)) return writing !== revision;
      if (writing !== revision) return true;
      const item = items[prefix];
      if (writing !== revision) return true;
      const row = previous[prefix]!;
      if (item !== row.value) break;
      const captured = capturedOf(item);
      if (captured === undefined || !captured.bounded || !peekVerified(item as object, captured)) break;
      prefix++;
    }
    let suffix = 0;
    while (prefix + suffix < minLen) {
      const nextIdx = length - 1 - suffix;
      const prevIdx = prevLen - 1 - suffix;
      if (!(nextIdx in items)) return writing !== revision;
      if (writing !== revision) return true;
      const item = items[nextIdx];
      if (writing !== revision) return true;
      const row = previous[prevIdx]!;
      if (item !== row.value) break;
      const captured = capturedOf(item);
      if (captured === undefined || !captured.bounded || !peekVerified(item as object, captured)) break;
      suffix++;
    }

    if (length < prevLen && prefix + suffix === length) {
      // Consume verified marks on kept prefix + suffix rows.
      for (let i = 0; i < prefix; i++) takeVerified(previous[i]!.value as object);
      const removeEnd = prevLen - suffix;
      for (let i = removeEnd; i < prevLen; i++) takeVerified(previous[i]!.value as object);
      const next = new Array<Row>(length);
      for (let i = 0; i < prefix; i++) next[i] = previous[i]!;
      for (let i = 0; i < suffix; i++) next[prefix + i] = previous[removeEnd + i]!;
      rows = next;
      rowIndex?.clear();
      for (let i = prefix; i < removeEnd && writing === revision; i++) {
        removeRow(previous[i]!, text);
      }
      return true;
    }

    if (length > prevLen && prefix + suffix === prevLen) {
      const insertCount = length - prevLen;
      if (insertCount > 8) return false;
      const insertedItems = new Array<unknown>(insertCount);
      const insertedCaptures = new Array<CapturedRender>(insertCount);
      const insertedIds = new Array<Identity>(insertCount);
      for (let i = 0; i < insertCount; i++) {
        const idx = prefix + i;
        if (!(idx in items)) return writing !== revision;
        if (writing !== revision) return true;
        const item = items[idx];
        if (writing !== revision) return true;
        const captured = capturedOf(item);
        if (captured === undefined || !captured.bounded) return false;
        const id = identityOf(captured.key, idx);
        if (writing !== revision) return true;
        // Reject duplicates against existing rows or earlier inserted items.
        for (let j = 0; j < prevLen; j++) {
          if (previous[j]!.identity === id) return false;
        }
        for (let j = 0; j < i; j++) {
          if (insertedIds[j] === id) return false;
        }
        insertedItems[i] = item;
        insertedCaptures[i] = captured;
        insertedIds[i] = id;
      }
      for (let i = 0; i < prefix; i++) takeVerified(previous[i]!.value as object);
      for (let i = prefix; i < prevLen; i++) takeVerified(previous[i]!.value as object);
      const before: Node = suffix === 0 ? text : rowStart(previous[prefix]!)!;
      const parent = text.parentNode!;
      const namespace = renderNamespace(parent, owner.namespace);
      const destination = namespace === owner.namespace ? owner : { ...owner, namespace };
      const insertedRows = new Array<Row>(insertCount);
      for (let i = 0; i < insertCount; i++) {
        const captured = insertedCaptures[i]!;
        const mounted = mountShown(captured, destination, place);
        if (writing !== revision) {
          mounted.dispose();
          for (let j = 0; j < i; j++) removeRow(insertedRows[j]!, text);
          return true;
        }
        const row: Row = { identity: insertedIds[i]!, slot: null, text: null, entry: mounted, value: insertedItems[i] };
        insertedRows[i] = row;
        const nodes = mounted.nodes;
        const curParent = text.parentNode!;
        for (let n = 0; n < nodes.length; n++) curParent.insertBefore(nodes[n]!, before);
      }
      const next = new Array<Row>(length);
      for (let i = 0; i < prefix; i++) next[i] = previous[i]!;
      for (let i = 0; i < insertCount; i++) next[prefix + i] = insertedRows[i]!;
      for (let i = 0; i < suffix; i++) next[prefix + insertCount + i] = previous[prefix + i]!;
      rows = next;
      rowIndex?.clear();
      return true;
    }

    return false;
  }

  function writeList(items: readonly unknown[]): void {
    const writing = revision;
    if (rows !== null && indexed && scope === undefined && tryFastWriteList(items, writing)) {
      return;
    }
    if (rows === null && indexed && scope === undefined) {
      clear();
      open('aw:list');
      rows = [];
      if (openListWindow !== null) view = openListWindow(text, more, true);
      const length = readListLength(items);
      if (writing !== revision || length === 0) return;
      const freshRows: Row[] = [];
      const freshValues: unknown[] = [];
      let allBounded = true;
      for (let i = 0; i < length; i++) {
        if (!(i in items)) {
          if (writing !== revision) return;
          continue;
        }
        if (writing !== revision) return;
        const item = items[i];
        if (writing !== revision) return;
        const captured = capturedOf(item);
        const identity = identityOf(captured?.key, i);
        if (writing !== revision) return;
        if (captured?.bounded) {
          freshRows.push({ identity, slot: null, text: null, entry: null, value: undefined });
        } else {
          allBounded = false;
          const anchor = text.ownerDocument.createTextNode('');
          freshRows.push({ identity, slot: createSlot(anchor, owner, indexed, undefined, place), text: anchor, entry: null, value: undefined });
        }
        freshValues.push(item);
      }
      if (freshRows.length === 0) return;
      if (!allBounded) {
        const parent = text.parentNode!;
        for (let i = 0; i < freshRows.length; i++) {
          const anchor = freshRows[i]!.text;
          if (anchor !== null) parent.insertBefore(anchor, text);
        }
      }
      rows = freshRows;
      rowValues = view === null ? rowValues : freshValues;
      view?.fit(freshRows.length, null);
      if (allBounded) {
        let unique = true;
        let maxNum = -Infinity;
        let seenIds: Set<Identity> | null = null;
        for (let i = 0; i < freshRows.length; i++) {
          const id = freshRows[i]!.identity;
          if (typeof id === 'number' && id > maxNum) {
            maxNum = id;
          } else {
            if (seenIds === null) {
              seenIds = new Set();
              for (let j = 0; j < i; j++) seenIds.add(freshRows[j]!.identity);
            }
            if (seenIds.has(id)) { unique = false; break; }
            seenIds.add(id);
          }
        }
        const firstParent = text.parentNode!;
        const namespace = renderNamespace(firstParent, owner.namespace);
        const destination = namespace === owner.namespace ? owner : { ...owner, namespace };
        for (let i = 0; i < freshRows.length && writing === revision; i++) {
          const row = freshRows[i]!;
          const value = freshValues[i];
          const captured = capturedOf(value)!;
          const mounted = mountShown(captured, destination, place);
          if (writing !== revision) {
            mounted.dispose();
            return;
          }
          row.entry = mounted;
          row.value = value;
          const parent = text.parentNode!;
          const nodes = mounted.nodes;
          for (let n = 0; n < nodes.length; n++) parent.insertBefore(nodes[n]!, text);
          if (view !== null && i + 1 < freshRows.length && view.enough(nodes[0] ?? text)) break;
        }
        rowsUniqueBounded = unique && writing === revision;
        if (writing === revision) tellShown();
        return;
      }
      rowsUniqueBounded = false;
      mountRows(freshRows, freshValues, writing);
      if (writing === revision) tellShown();
      return;
    }
    if (rows === null) {
      clear();
      open('aw:list');
      rows = [];
    }

    // These operations belong to the list instance, not each update. In
    // particular, a retained list does not allocate two new row closures per
    // reconciliation, and moving the range does not leave a captured parent.
    rowOperations ??= {
      identity: rowIdentity,
      create(identity, value) {
        // Numbered server and adoption builds keep their matching ranges.
        if (indexed && scope === undefined && capturedOf(value)?.bounded) {
          return { identity, slot: null, text: null, entry: null, value: undefined };
        }
        const anchor = text.ownerDocument.createTextNode('');
        // Keep this detached until matching succeeds. A later getter can throw.
        const rowScope = scope === undefined ? undefined : { creations: scope.creations, id: `${scope.id}r${rowsMade++}` };
        return { identity, slot: createSlot(anchor, owner, indexed, rowScope, place), text: anchor, entry: null, value: undefined };
      },
      remove(row) {
        removeRow(row, text);
      },
      removeAll(removed, superseded) {
        const opening = openingAnchor;
        const parent = opening !== null ? text.parentElement : null;
        const leavingActive = leaveInUse();
        const canBulk = pageKeeper?.swapping !== true && opening !== null && parent !== null && parent.firstChild === opening && parent.lastChild === text
          && (!leavingActive || !removed.some((row) => row.slot !== null || (row.entry !== null && row.entry.nodes.some(staysToLeave))));
        if (!canBulk) {
          for (const row of removed) {
            if (superseded?.()) break;
            removeRow(row, text);
          }
          return;
        }
        const detached: (Node | null)[] = new Array(removed.length);
        let disposedCount = 0;
        let expectedNodes = 0;
        const allBounded = removed.every((row) => row.slot === null);
        const dispose = () => {
          for (let i = 0; i < removed.length; i++) {
            if (superseded?.()) break;
            const row = removed[i]!;
            disposedCount = i + 1;
            if (row.slot !== null) {
              detached[i] = row.text;
              expectedNodes++;
              row.slot.dispose();
            } else if (row.entry !== null) {
              const entry = row.entry;
              row.entry = null;
              row.value = undefined;
              if (entry.nodes.length === 1) {
                detached[i] = entry.nodes[0]!;
                expectedNodes++;
              } else {
                detached[i] = null;
              }
              entry.dispose();
            } else {
              detached[i] = null;
            }
          }
        };
        const remove = () => {
          if (
            disposedCount === removed.length
            && !superseded?.()
            && text.parentElement === parent
            && parent.firstChild === opening
            && parent.lastChild === text
            && parent.childNodes.length === expectedNodes + 2
            && (!leaveInUse() || !detached.some((node) => node !== null && staysToLeave(node)))
          ) {
            parent.replaceChildren(opening, text);
          } else {
            for (let i = 0; i < disposedCount; i++) {
              const node = detached[i];
              if (node === null || node === undefined) continue;
              if (removed[i]!.slot !== null) {
                removeUnlessEnclosed(node, () => (node as Text).remove());
              } else {
                removeOwnedNode(text, node);
              }
            }
          }
        };
        if (allBounded) {
          const roots = leavingActive ? removed.flatMap((row) => row.entry?.nodes ?? []) : [text];
          disposeBeforeRemoving(roots, dispose, () => removeUnlessEnclosed(text, remove));
        } else {
          try {
            dispose();
          } finally {
            remove();
          }
        }
      },
    };
    const index = rowIndex ??= createRetainedListIndex<Row>();
    const next = index.reconcile(rows, items, rowOperations, () => writing !== revision);
    if (writing !== revision) return;
    if (!indexed) index.clear();
    // A new bounded component has no DOM until the forward mount below.
    // With retained rows already in order, only new anchors need placement.
    if (!next.ordered || hasNewAnchor(next.created)) {
      placeRows(next.entries, next.ordered, text, firstNode, insertRanges, next.created.length);
    }

    if (writing !== revision) return;
    if (view !== null) {
      rowValues = next.values;
      view.fit(next.rows.length, placeOfWindow(next.rows));
    }
    rows = next.rows;
    mountRows(rows, next.values, writing);
    if (writing === revision) tellShown();
    if (writing === revision && indexed && scope === undefined && next.entries.length > 0) {
      let ok = true;
      for (let i = 0; i < next.entries.length; i++) {
        const entry = next.entries[i]!;
        if (entry.duplicate || entry.row.slot !== null || entry.row.entry === null) {
          ok = false;
          break;
        }
      }
      rowsUniqueBounded = ok;
    } else {
      rowsUniqueBounded = false;
    }
  }

  /**
   * A server page (`page(...)` returned by a server function): its HTML, bound by its program.
   * The same bound page, or its next generation, updates in place; a replacement still streaming
   * its first generation waits behind the current one.
   */
  function writePage(value: Parameters<MountedPage['update']>[0]): void {
    if (page !== null && page.accepts(value)) {
      page.update(value);
      return;
    }
    if (page !== null && page.holds(value)) return;
    clear();
    open('aw:page');
    page = buildInScope(scope, 'v', () => mountPage(value, scope?.creations));
    const parent = text.parentNode!;
    for (const node of page.nodes) parent.insertBefore(node, text);
  }

  const show = (value: unknown): void => {
    if (Array.isArray(value)) {
      writeList(value);
      return;
    }

    if (isRenderablePage(value)) {
      writePage(value);
      currentValue = undefined;
      return;
    }

    const captured = capturedOf(value);

    if (captured === undefined) {
      if (entry !== null || page !== null || rows !== null || openingAnchor !== null) {
        handToKeeper();
        clear();
      }
      setTextData(text, value);
      currentValue = undefined;
      return;
    }

    // A row cache reused this exact value, verified unchanged, with no edit
    // since (`list-map.ts`): updating it again would find nothing to do.
    if (value === currentValue && entry !== null && takeVerified(value as object, captured)) {
      return;
    }

    writeProgram(captured);
    currentValue = value;
  };

  const slot = {
    write(value: unknown) {
      if (disposed) {
        return;
      }

      const writing = ++revision;
      const presentation = presentationOf(value);
      const next = presentation === undefined ? value
        : presentation.retain && hasReadyValue ? lastReadyValue
        : presentation.shown;

      show(next);

      if (writing !== revision) return;
      if (presentation === undefined) {
        lastReadyValue = next;
        hasReadyValue = true;
      }
    },
    /** The first node of this slot's range. */
    first(): Node {
      return openingAnchor ?? entry?.nodes[0] ?? text;
    },
    /** Move the whole range, in order, before `reference`. */
    moveBefore(reference: Node): void {
      moveRange(slot.first(), text, reference);
    },
    dispose() {
      revision++;
      clear();
      if (pageKeeper !== null && place === text) pageKeeper.end(text);
      lastReadyValue = undefined;
      hasReadyValue = false;
      disposed = true;
    },
    handToKeeper,
    /** Dispose, and remove the end anchor too. */
    remove() {
      slot.dispose();
      removeUnlessEnclosed(text, () => text.remove());
    },
  };
  return slot;
}

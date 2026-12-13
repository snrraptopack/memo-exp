/** Stored JSX carries captured inputs for one compiled DOM binding program. */
import type { Entity } from './kernel';
import type { ServerView, ViewTemplate } from './view';
import type { CondBranchFactory } from './cond';
import { joinText, setTextData } from './setters';
import type { createWriteBatch } from './write-batch';
import { reconcileList, type RowOperations } from './list-values';
import { createRetainedListIndex, type RetainedListIndex } from './list-index';
import { takeVerified } from './list-map';
import { buildInScope, reserveCreationScope, type CreationScope } from './creation-scope';
import type { MountedPage } from './content-region';
import { isRenderablePage, mountPage } from './page-bridge';
import { disposeBeforeRemoving, nextStaying, removeNode, removeUnlessEnclosed } from './leave-bridge';
import { createComputation } from './computation';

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
  /** A server program's row as its values, when its sites allow (`PrintedProgram`). */
  readonly print?: PrintedProgram;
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
  ): string;
}

/** A server's element record, as a printed row's writer uses it (`server/src/element-record.ts`). */
export interface PrintedElement extends Element {
  openTag(markers: boolean): string;
}
export interface CapturedRender {
  readonly program: RenderProgram;
  readonly values: readonly unknown[];
  /** The root element's `key`; undefined when it has none. */
  readonly key: unknown;
}

/** What a stored JSX value holds, and its identity among a list's rows once one is built. */
interface Captured extends CapturedRender {
  identity: string | undefined;
}

interface Presentation {
  readonly shown: unknown;
  readonly retain: boolean;
}

/**
 * A stored JSX value. What it holds is in a private field: looking it up must not invoke a getter
 * or proxy trap on an ordinary object passed to a child slot, and `#captured in value` runs
 * neither (a proxy forwards no private name). Holding it in the value costs no table entry, as a
 * `WeakMap` did, once per row of every list (`wiki5/decisions.md`).
 */
class StoredRender {
  readonly #captured: Captured;

  constructor(captured: Captured) {
    this.#captured = captured;
  }

  static of(value: object): Captured | undefined {
    return #captured in value ? value.#captured : undefined;
  }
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
export function createRenderValue(program: RenderProgram, values: readonly unknown[], key?: unknown): object {
  return new StoredRender({ program, values, key, identity: undefined });
}

/** Select the key from captures that have already evaluated in source order. */
export function createKeyedRenderValue(program: RenderProgram, values: readonly unknown[], keyIndex: number): object {
  return createRenderValue(program, values, values[keyIndex]);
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
  return typeof value === 'object' && (StoredRender.of(value) !== undefined || StoredPresentation.of(value) !== undefined) || isRenderablePage(value) ? value : String(value);
}

function capturedOf(value: unknown): Captured | undefined {
  return value !== null && typeof value === 'object' ? StoredRender.of(value) : undefined;
}

/**
 * The stored JSX value `value` holds: its program, values and key. Shared by a browser's slot and a
 * server's region (`view-region.ts`), so both decide alike what a value shows.
 */
export const capturedRender: (value: unknown) => CapturedRender | undefined = capturedOf;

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

/** One row of a list: its identity and the slot that renders it. */
interface Row {
  readonly identity: string;
  readonly slot: ValueSlot;
  readonly text: Text;
}

/**
 * A row keeps its DOM while its identity stays: the element's `key` when it has
 * one, its position otherwise, as the reference matches children
 * (`wiki/compiler/conditionals-and-lists.md`, "Lists").
 */
export function rowIdentity(item: unknown, index: number): string {
  const captured = capturedOf(item);
  const key = captured?.key;
  if (key === undefined || key === null) return `#${index}`;
  // Converting an object key may run its `toString`, so it runs every time.
  if (typeof key === 'object' || typeof key === 'function') return `key=${String(key)}`;
  // A value's primitive key never changes: build its identity once, which a
  // reused row value (`list-map.ts`) then keeps across updates.
  return captured!.identity ??= `key=${String(key)}`;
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
    const fragment = document.createDocumentFragment();
    fragment.appendChild(text);
    const slot = createValueSlot(text, { id, batch, entity, namespace });
    slot.write(read());
    return {
      nodes: [fragment],
      update() { slot.write(read()); },
      dispose() { slot.dispose(); },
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
  if (slot === null && !siteScopes.has(text)) siteScopes.set(text, reserveCreationScope());
  if (slot === null && (value === null || typeof value !== 'object')) {
    setTextData(text, value);
    return null;
  }
  return slot ?? createSlot(text, owner, indexed, siteScopes.get(text));
}
const siteScopes = new WeakMap<Text, CreationScope | undefined>();

function createSlot(text: Text, owner: RenderOwner, indexed: boolean, scope = reserveCreationScope()): ValueSlot {
  /** Rows made so far: each row's slot is numbered under this one by the order it was made. */
  let rowsMade = 0;
  let currentProgram: RenderProgram | null = null;
  let currentKey: unknown;
  /** The stored JSX value last written through `writeProgram`. */
  let currentValue: unknown;
  let entry: RenderEntry | null = null;
  let rows: Row[] | null = null;
  let rowIndex: RetainedListIndex<Row> | null = null;
  let rowOperations: RowOperations<Row> | null = null;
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
    const retired = entry;
    const retiredPage = page;
    const retiredRows = rows;
    entry = null;
    page = null;
    rows = null;
    currentProgram = null;
    currentKey = undefined;
    currentValue = undefined;
    // What is disposed here has its nodes removed right after, so what it holds leaves with them
    // (`leave.ts`, `disposeBeforeRemoving`); inside a node an enclosing region removes whole, this
    // range leaves with that node too.
    const dispose = () => {
      retired?.dispose();
      retiredPage?.dispose();
      if (retiredRows !== null) for (const row of retiredRows) row.slot.dispose();
    };
    const roots = range();
    // Nested regions may replace their roots. Remove the live range between anchors rather than
    // relying on the nodes returned by the original mount. Inside a node an enclosing region
    // removes whole, the range leaves with it, unless a cleanup or that region's removal moves it
    // out first: decided once that region has removed its nodes (`removeUnlessEnclosed`).
    const opening = openingAnchor;
    openingAnchor = null;
    const remove = opening === null ? undefined : () => removeUnlessEnclosed(text, () => {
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

  function writeProgram(captured: CapturedRender): void {
    // Re-evaluating one JSX expression changes its captures, not its DOM
    // identity. Each consuming slot still owns a separate mounted entry. A
    // changed key is a new identity, so it mounts again.
    if (currentProgram === captured.program && Object.is(currentKey, captured.key) && entry !== null) {
      entry.update(captured.values);
      return;
    }

    clear();
    open('aw:value');
    const parent = text.parentNode!;
    const namespace = renderNamespace(parent, owner.namespace);
    entry = buildInScope(scope, 'v', () => captured.program.mount(captured.values, { ...owner, namespace }));
    currentProgram = captured.program;
    currentKey = captured.key;

    for (const node of entry.nodes) {
      parent.insertBefore(node, text);
    }
  }

  function writeList(items: readonly unknown[]): void {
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
      create(identity) {
        const anchor = text.ownerDocument.createTextNode('');
        text.parentNode!.insertBefore(anchor, text);
        const rowScope = scope === undefined ? undefined : { creations: scope.creations, id: `${scope.id}r${rowsMade++}` };
        return { identity, slot: createSlot(anchor, owner, indexed, rowScope), text: anchor };
      },
      remove(row) {
        row.slot.remove();
      },
    };
    if (indexed) {
      rowIndex ??= createRetainedListIndex<Row>();
    }
    const next = rowIndex === null
      ? reconcileList(rows, items, rowOperations)
      : rowIndex.reconcile(rows, items, rowOperations);

    // Place rows from the end, moving only a row not already before the next.
    let reference: Node = text;
    for (let index = next.rows.length - 1; index >= 0; index--) {
      const row = next.rows[index]!;
      // A row leaving with `leave` between two rows doesn't put the first out of place.
      if (nextStaying(row.text) !== reference) row.slot.moveBefore(reference);
      reference = row.slot.first();
    }

    rows = next.rows;
    rows.forEach((row, index) => row.slot.write(next.values[index]));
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
      clear();
      setTextData(text, value);
      currentValue = undefined;
      return;
    }

    // A row cache reused this exact value, verified unchanged, with no edit
    // since (`list-map.ts`): updating it again would find nothing to do.
    if (value === currentValue && entry !== null && takeVerified(value as object)) {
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

      const presentation = presentationOf(value);
      const next = presentation === undefined ? value
        : presentation.retain && hasReadyValue ? lastReadyValue
        : presentation.shown;

      show(next);

      if (presentation === undefined) {
        lastReadyValue = next;
        hasReadyValue = true;
      }
    },
    /** The first node of this slot's range. */
    first(): Node {
      return openingAnchor ?? text;
    },
    /** Move the whole range, in order, before `reference`. */
    moveBefore(reference: Node): void {
      const parent = reference.parentNode!;
      let node: Node | null = slot.first();
      while (node !== null) {
        const next: Node | null = node === text ? null : node.nextSibling;
        parent.insertBefore(node, reference);
        node = next;
      }
    },
    dispose() {
      clear();
      lastReadyValue = undefined;
      hasReadyValue = false;
      disposed = true;
    },
    /** Dispose, and remove the end anchor too. */
    remove() {
      slot.dispose();
      removeUnlessEnclosed(text, () => text.remove());
    },
  };
  return slot;
}

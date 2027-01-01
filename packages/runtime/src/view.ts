/**
 * Server views (`wiki/compiler/server-html.md`): a template's record in a server program, which writes its HTML
 * as text instead of building nodes. Nothing on a server receives a node (effects and refs are
 * disabled there), so a template only has to print what a browser render of it would hold.
 *
 * A server program (one compiled with `routedEnvironment: 'server'`) calls `cloneView` where the
 * browser's program calls `cloneTemplate`, and writes a site to its view's hole where the browser's
 * writes a node. The server's document makes the view (`packages/server/src/view.ts`): this module
 * only numbers it and holds what both sides share, so the numbering stays in one place
 * (`adoption.ts`).
 *
 * Holes are numbered at compile time: every node of the template, in document order, with the roots
 * first-to-last. A text site's hole holds its text; an element with dynamic sites holds a record the
 * browser's own setters write; a hole the runtime's region code needs as a node gives it an anchor.
 */
import type { Creations } from './adoption';
import type { CreationScope } from './creation-scope';
import { reserveIn } from './creation-scope';
import { getActiveEnvironment } from './kernel';
import { readListLength } from './list-values';
import type { TemplateNode } from './markup';
import { disposeSlot, routeWrites, type RenderOwner, type RenderProgram, type ValueSlot } from './render-value';
import { createPrintedRowList, type PrintedRowList, type RowFactory, type RowKey } from './row-list';
import { ViewRegion } from './view-region';
import { ViewCond } from './view-cond';
import type { CondBranchFactory, CondRegion } from './cond';
import { joinText, textValue } from './setters';
import { unnumberedDocument } from './adoption-bridge';
import type { PreparedRange } from './prepared-region';

/** A template as a server program describes it: the browser's description, and which elements get records. */
export interface ViewTemplate {
  readonly roots: readonly TemplateNode[];
  /** The holes of elements with dynamic sites, whose record `e(k)` gives. */
  readonly records: readonly number[];
  /**
   * How many fragments the browser's program makes right after its clone: one for each root that
   * is a text or a region, unless the caller takes the whole clone (`template.ts`). Each is a
   * creation the browser numbers and writes nothing for, so the view takes their numbers too.
   */
  readonly fragments: number;
  /** Compiled by the server's document on first use, once per namespace (`packages/server/src/view.ts`). */
  html: unknown;
  svg: unknown;
}

/** One clone of a view template on the server. */
export interface ServerView {
  /** Each hole's content: a text's string, an element's record, or a region's record. */
  readonly v: unknown[];
  /**
   * The creation scope each child site reserved at its first write (`childSlot` keeps the same
   * per text node), so the slot an object makes later numbers its content where the browser does.
   * `null` once reserved without numbering.
   */
  s: Array<CreationScope | null | undefined> | null;
  /**
   * The numbering the view was cloned under, when the render numbers what it creates. Its sites
   * reserve their numbers from it at their first write, which a program makes during the mount
   * that cloned the view, so it is the active environment's without looking that up again.
   */
  readonly c: Creations | undefined;
  /** Writes the text at hole `k`: into the hole, or as the end text of the region it holds. */
  t(k: number, text: string): void;
  /** The record of the element at hole `k`, written by the browser's setters. */
  e(k: number): Element;
  /**
   * The namespace content at hole `k` is created in: its parent element's, as a browser's slot
   * reads it from the node around its anchor (`renderNamespace`). A root's is `inherited`, or
   * `html`, as a browser's root sits in a fragment.
   */
  n(k: number, inherited?: 'html' | 'svg'): 'html' | 'svg';
  /**
   * The elements a browser's clone has at its top level, read-only: its root elements (name,
   * attributes, text), and those a region at a root holds. A view has no child nodes, so code that
   * reads elements reads them here (`head.ts`).
   */
  elements(): Element[];
}

/** Whether a node is a server's view. */
export function isServerView(node: unknown): node is ServerView {
  return typeof (node as Partial<ServerView> | null)?.elements === 'function';
}

/** What a server document provides; a browser document has none. */
export interface ViewDocument {
  cloneView(template: ViewTemplate, namespace: 'html' | 'svg', id: string | undefined, creations: Creations | undefined): ServerView;
  /**
   * A prepared region's range as a record (`viewPrepared`): `label` is its opening comment's data,
   * and the ids the numbers its two comments took. Staging a draft takes the number of the
   * browser's fragment for it.
   */
  preparedRange(label: string, openId: string | undefined, closeId: string | undefined): PreparedRange;
}

const NO_RECORDS: readonly number[] = /* @__PURE__ */ Object.freeze([]);

/**
 * Whether the active document is a server's, which writes views. The runtime's own programs ask
 * this to clone a view there, as a server program does, and a template elsewhere (`transition.ts`).
 */
export function rendersViews(): boolean {
  return (unnumberedDocument(getActiveEnvironment().document) as Partial<ViewDocument>).cloneView !== undefined;
}

export function createViewTemplate(roots: readonly TemplateNode[], records: readonly number[] = NO_RECORDS, fragments = 0): ViewTemplate {
  return { roots, records, fragments, html: null, svg: null };
}

/**
 * A view of `template`, numbered as the browser's clone of it is (`cloneTemplate`): one creation,
 * so a browser adopting this HTML takes its nodes for that clone, then one for each fragment the
 * browser's program makes for a root.
 */
export function cloneView(template: ViewTemplate, namespace?: 'html' | 'svg'): ServerView {
  return clone(template, namespace ?? 'html', true, false);
}

/**
 * `cloned`: a template's clone, which tells the session its HTML carries numbers, as `cloneTemplate`
 * does; a text the runtime creates does not. `fragmentFirst`: the browser made a fragment before it.
 */
function clone(template: ViewTemplate, namespace: 'html' | 'svg', cloned: boolean, fragmentFirst: boolean): ServerView {
  const environment = getActiveEnvironment();
  const document = unnumberedDocument(environment.document) as Partial<ViewDocument>;
  if (document.cloneView === undefined) {
    throw new Error('auwla: this program was compiled for the server (`routedEnvironment: \'server\'`) and renders only there');
  }
  const creations = environment.creations;
  let id: string | undefined;
  if (creations !== undefined) {
    if (cloned) creations.cloned = true;
    if (fragmentFirst) creations.next();
    id = creations.next();
    for (let fragment = 0; fragment < template.fragments; fragment++) creations.next();
  }
  return document.cloneView(template, namespace, id, creations);
}

// Pure, so a browser bundle that imports only `rendersViews` from here drops them.
const TEXT_VIEW = /* @__PURE__ */ createViewTemplate(['']);
const TEXT_THEN_FRAGMENT = /* @__PURE__ */ createViewTemplate([''], [], 1);
const EMPTY_VIEW = /* @__PURE__ */ createViewTemplate([]);

/**
 * What a component that renders nothing returns on a server (`core/emit/dom.ts`, `returnNodes`): a
 * view with no roots, which takes the number the browser's empty fragment takes and prints nothing.
 */
export function emptyView(): ServerView {
  return clone(EMPTY_VIEW, 'html', false, false);
}

/**
 * A view of one empty text root, for the runtime's own programs that make a text and a fragment
 * to hold a slot in a browser (`valueBranch`, `<head>`, an opaque component): numbered as those two
 * are, in the order the browser makes them. Its hole 0 takes the slot as a region (`viewRegion`).
 */
export function cloneTextView(fragmentFirst: boolean): ServerView {
  return fragmentFirst ? clone(TEXT_VIEW, 'html', false, true) : clone(TEXT_THEN_FRAGMENT, 'html', false, false);
}

/*
 * The runtime's own programs on a server (`view-bridge.ts`, installed by `server.ts`): each makes
 * what the program's browser side makes, as a view, numbered alike, so the browser side carries
 * only the call.
 */

/** A dynamic tag's or `Transition`'s element: one creation, its children a region in hole 1. */
export interface HeldElement {
  readonly element: Element;
  readonly node: Node;
  readonly content: ValueSlot;
}

/** A content holder: the view, and the slot for what it shows. */
export interface HeldContent {
  readonly node: Node;
  readonly content: ValueSlot;
}

/** A `<head>` block's holder, showing a value as `childSlot` would and releasing it. */
export interface HeldHead {
  readonly holder: ServerView;
  readonly show: (value: unknown) => void;
  readonly release: () => void;
}

const elementViews = new Map<string, ViewTemplate>();

/** `<tag>` holding its children, as the browser's `cloneTemplate([[tag, 0, '']])` and its slot. */
export function viewElement(tag: string, namespace: 'html' | 'svg', owner: RenderOwner): HeldElement {
  let template = elementViews.get(tag);
  if (template === undefined) elementViews.set(tag, template = createViewTemplate([[tag, 0, '']], [0]));
  const view = cloneView(template, namespace);
  return { element: view.e(0), node: view as unknown as Node, content: viewRegion(view, 1, owner, false) };
}

/** An opaque component's content: the browser's fragment, then its text holding a slot. */
export function viewContent(owner: RenderOwner): HeldContent {
  const view = cloneTextView(true);
  return { node: view as unknown as Node, content: viewRegion(view, 0, owner, false) };
}

/**
 * A prepared region's range (`prepared-region.ts`): the server document's record, numbered as the
 * browser's creations are. Without a parent the browser's range makes its own fragment first
 * (`ownHolder`), then its two comments; each draft's fragment takes its number when it is staged.
 * Undefined when the active document renders no views: the region then takes the browser's range.
 */
export function viewPrepared(id: string, ownHolder: boolean): PreparedRange | undefined {
  if (!rendersViews()) return undefined;
  const environment = getActiveEnvironment();
  const document = unnumberedDocument(environment.document) as unknown as ViewDocument;
  const creations = environment.creations;
  if (creations === undefined) return document.preparedRange(`aw:g:${id}`, undefined, undefined);
  if (ownHolder) creations.next();
  const open = creations.next();
  return document.preparedRange(`aw:g:${id}`, open, creations.next());
}

/** A `<head>` block: the browser's fragment and text, the slot made by the first object (`viewSlot`). */
export function viewHead(owner: RenderOwner): HeldHead {
  const view = cloneTextView(true);
  let slot: ValueSlot | null = null;
  return {
    holder: view,
    show(value) {
      (slot = viewSlot(slot, view, 0, value, owner, false))?.write(value);
    },
    release() {
      slot = disposeSlot(slot);
    },
  };
}

/**
 * The server's `childSlot` for the text site at hole `k`: text while the value is a primitive, and
 * from the first object on, a region in the hole (`view-region.ts`), deciding as the browser's slot
 * does.
 */
export function viewSlot(
  slot: ValueSlot | null,
  view: ServerView,
  k: number,
  value: unknown,
  owner: RenderOwner,
  indexed: boolean,
): ValueSlot | null {
  if (slot !== null) return slot;
  // The site's number is taken at its first write, as `childSlot` takes it (`adoption.ts`), from
  // the numbering the view was cloned under. An unnumbered render takes none.
  const creations = view.c;
  let scopes: ServerView['s'] = null;
  if (creations !== undefined) {
    scopes = view.s ??= [];
    if (scopes[k] === undefined) scopes[k] = reserveIn(creations);
  }
  if (value === null || typeof value !== 'object') {
    view.t(k, textValue(value));
    return null;
  }
  return placeRegion(view, k, owner, indexed, scopes?.[k] ?? undefined);
}

/**
 * The server's `createValueSlot` (or `createIndexedValueSlot`) for the text site at hole `k`: a
 * region from its first write, text included, for a site whose slot must see every value (a source's
 * site keeps the last ready one). Numbered as the browser's slot is, when it is created.
 */
export function viewRegion(view: ServerView, k: number, owner: RenderOwner, indexed: boolean): ValueSlot {
  const creations = view.c;
  return placeRegion(view, k, owner, indexed, creations === undefined ? undefined : reserveIn(creations));
}

function placeRegion(view: ServerView, k: number, owner: RenderOwner, indexed: boolean, scope: CreationScope | undefined): ViewRegion {
  // The hole's text so far is the region's until its first write, as the anchor's was.
  const content = view.v[k];
  const region = new ViewRegion({ ...owner, namespace: view.n(k, owner.namespace) }, indexed, scope, typeof content === 'string' ? content : '');
  view.v[k] = region;
  return region;
}

/**
 * The server's `routeSlot` for the placeholder at hole `k`: the same reads and writes
 * (`routeWrites`), into the hole through `viewSlot`, or a region from the first write when `eager`.
 */
export function viewRouteSlot(view: ServerView, k: number, owner: RenderOwner, eager: boolean, read: () => unknown): { update(): void; dispose(): void } {
  let slot: ValueSlot | null = null;
  return routeWrites(owner, read, (next) => {
    if (eager) (slot ??= viewRegion(view, k, owner, false)).write(next);
    else (slot = viewSlot(slot, view, k, next, owner, false))?.write(next);
  }, () => {
    slot = disposeSlot(slot);
  });
}

/**
 * The server's `valueBranch`: a view of one text root, which takes the numbers the browser's text
 * and fragment take (`cloneTextView`), holding a region (`viewRegion`) that takes the slot's.
 */
export function viewValueBranch(
  id: string,
  batch: RenderOwner['batch'],
  entity: RenderOwner['entity'],
  namespace: RenderOwner['namespace'],
  read: () => unknown,
): CondBranchFactory {
  return () => {
    const view = cloneTextView(false);
    const slot = viewRegion(view, 0, { id, batch, entity, namespace }, false);
    slot.write(read());
    return {
      nodes: [view as unknown as Node],
      update() { slot.write(read()); },
      dispose() { slot.dispose(); },
    };
  };
}

/** Flat captured values for a printable server `viewRowList`, printed without per-row views. */
export interface PrintedRowBuffer {
  readonly print: NonNullable<RenderProgram['print']>;
  readonly values: unknown[];
  readonly stride: number;
  readonly count: number;
  /** Original array indices when a sparse `map` skipped holes; `null` when dense `0..count-1`. */
  readonly indices: readonly number[] | null;
}

/** A row list in its hole: the view prints its committed rows (or flat printed buffer), then the hole's empty end text. */
export class ViewRows {
  printed: PrintedRowBuffer | null = null;
  constructor(
    readonly list: PrintedRowList,
    readonly namespace: 'html' | 'svg' = 'html',
    readonly scope: CreationScope | undefined = undefined,
  ) {}
}

/** A static leaf component's view in its hole: replaces the placeholder with no trailing empty text. */
export class ViewLeaf {
  constructor(readonly node: ServerView) {}
}

/** Place a compiled leaf component's server view directly into hole `k`, matching `_text.replaceWith(_leaf.node)`. */
export function viewLeaf(view: ServerView, k: number, node: unknown): void {
  view.v[k] = new ViewLeaf(node as ServerView);
}

const arrayIterator = Array.prototype[Symbol.iterator];

/**
 * The server's `createRowList` for the text site at hole `k`: the same list with no anchor
 * (`createPrintedRowList`), numbered under the number it takes now, as the browser's list takes one
 * where it is created. When `print` and `capture` are provided (a stateless printable row template),
 * the initial pass captures values into one flat buffer so `server/src/view.ts` prints rows directly
 * without cloning a `ServerView` per row, falling back transparently on non-primitives, object keys,
 * custom iterables, or subsequent updates.
 */
export function viewRowList(
  view: ServerView,
  k: number,
  owner: RenderOwner,
  key: RowKey | null,
  create: RowFactory,
  keyPath?: readonly string[] | null,
  print?: NonNullable<RenderProgram['print']>,
  stride?: number,
  capture?: (buf: unknown[], offset: number, item: unknown, index: number) => void,
): PrintedRowList {
  const creations = view.c;
  const scope = creations === undefined ? undefined : reserveIn(creations);
  const namespace = view.n(k, owner.namespace ?? 'html');
  const list = createPrintedRowList(owner, key, create, keyPath, scope);
  const holder = new ViewRows(list, namespace, scope);
  view.v[k] = holder;
  if (print === undefined || print.write === undefined || stride === undefined || capture === undefined) {
    return list;
  }

  let first = true;
  let hasRoutes = false;
  const checked = print.values;
  const checkLen = checked.length;

  function tryPrint(items: unknown, dense: boolean): boolean {
    if (!first || hasRoutes) return false;
    first = false;
    if (!Array.isArray(items)) return false;
    if (dense && items[Symbol.iterator] !== arrayIterator) return false;
    const length = readListLength(items);
    const values = new Array<unknown>(length * stride!);
    let indices: number[] | null = null;
    let count = 0;
    for (let index = 0; index < length; index++) {
      if (!dense && !(index in items)) {
        if (indices === null) {
          indices = new Array<number>(count);
          for (let at = 0; at < count; at++) indices[at] = at;
        }
        continue;
      }
      const item = items[index];
      if (key !== null) {
        const rowKey = key(item, index);
        if (rowKey !== null && (typeof rowKey === 'object' || typeof rowKey === 'function')) return false;
      }
      const offset = count * stride!;
      capture!(values, offset, item, index);
      for (let c = 0; c < checkLen; c++) {
        const entry = values[offset + checked[c]!];
        if (entry !== null && (typeof entry === 'object' || typeof entry === 'function')) return false;
      }
      if (indices !== null) indices.push(index);
      count++;
    }
    if (count > 0 && scope !== undefined) scope.creations.cloned = true;
    holder.printed = { print: print!, values, stride: stride!, count, indices };
    return true;
  }

  return {
    map(receiver, unedited) {
      if (tryPrint(receiver, false)) return;
      holder.printed = null;
      list.map(receiver, unedited);
    },
    from(items, unedited) {
      if (tryPrint(items, true)) return;
      holder.printed = null;
      list.from(items, unedited);
    },
    route(peek, version, routeKey) {
      hasRoutes = true;
      holder.printed = null;
      list.route(peek, version, routeKey);
    },
    watch() {
      list.watch();
    },
    changed() {
      return list.changed();
    },
    refresh(computation) {
      if (holder.printed !== null) return;
      list.refresh(computation);
    },
    invalidate() {
      first = false;
      holder.printed = null;
      list.invalidate();
    },
    committed() {
      return list.committed();
    },
    dispose() {
      first = false;
      holder.printed = null;
      list.dispose();
    },
  };
}

/**
 * The server's `createCondRegion` for the placeholder at hole `k`: a record there that shows one
 * branch (`view-cond.ts`), numbered under the number it takes now, as the browser's region takes
 * one where it is created. A first branch that fails to build leaves the region disposed.
 */
export function viewCond(
  view: ServerView,
  k: number,
  id: string,
  pick: () => number,
  branches: readonly (CondBranchFactory | null)[],
): CondRegion {
  // The browser's region creates its two comments, numbered, before it reserves its own number.
  const creations = view.c;
  let region: ViewCond;
  if (creations === undefined) {
    region = new ViewCond(id, pick, branches, undefined, undefined, undefined);
  } else {
    const open = creations.next();
    const close = creations.next();
    region = new ViewCond(id, pick, branches, reserveIn(creations), open, close);
  }
  view.v[k] = region;
  try {
    region.update();
  } catch (failure) {
    try { region.dispose(); } catch { /* Preserve the first branch's failure. */ }
    throw failure;
  }
  return region;
}

/**
 * The server's `fuseText` at hole `k`: one string while every part is text, then a region for each
 * part (`ViewFused`).
 */
export function viewFuse(
  fused: readonly ValueSlot[] | null,
  view: ServerView,
  k: number,
  parts: readonly unknown[],
  owner: RenderOwner,
): readonly ValueSlot[] | null {
  if (fused === null) {
    if (!parts.some((part) => part !== null && typeof part === 'object')) {
      view.t(k, joinText(parts));
      return null;
    }
    fused = expandFused(view, k, parts.length, owner);
  }
  for (let index = 0; index < fused.length; index++) fused[index]!.write(parts[index]);
  return fused;
}

/**
 * A fused text holding an object, as a record in its hole: one region per part, as the browser's
 * `expandFused` makes a slot per part (`render-value.ts`), each reserving its number in order. The
 * browser's first slot ends at the site's own text, each further one at a text it creates through
 * the text's own document, which numbers nothing.
 */
export class ViewFused {
  constructor(readonly regions: readonly ViewRegion[]) {}
}

function expandFused(view: ServerView, k: number, count: number, owner: RenderOwner): readonly ValueSlot[] {
  const creations = view.c;
  const regionOwner = { ...owner, namespace: view.n(k, owner.namespace ?? 'html') };
  const regions: ViewRegion[] = [];
  for (let index = 0; index < count; index++) {
    regions.push(new ViewRegion(regionOwner, true, creations === undefined ? undefined : reserveIn(creations), ''));
  }
  view.v[k] = new ViewFused(regions);
  return regions;
}

/**
 * Server views (`wiki5/design.md`): a template's record in a server program, which writes its HTML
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
import type { TemplateNode } from './markup';
import type { RenderOwner, ValueSlot } from './render-value';
import { ViewRegion } from './view-region';
import { ViewCond } from './view-cond';
import type { CondBranchFactory, CondRegion } from './cond';
import { joinText, textValue } from './setters';
import { unnumberedDocument } from './adoption-bridge';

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
  /** Each hole's content: a text's string, an element's record, or the container of an anchor. */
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
  /** The node region code inserts before at hole `k`: a text, or a comment for a region. */
  a(k: number): Node;
  /** Writes the text at hole `k`: into the hole, or into its anchor once `a(k)` made one. */
  t(k: number, text: string): void;
  /** The record of the element at hole `k`, written by the browser's setters. */
  e(k: number): Element;
  /**
   * The namespace content at hole `k` is created in: its parent element's, as a browser's slot
   * reads it from the node around its anchor (`renderNamespace`). A root's is `inherited`, given,
   * as a browser's root sits in a fragment.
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
  /** Set only where a test renders a browser's build to compare with (`markup.ts`, `refuseBrowserProgram`). */
  readonly rendersBrowserPrograms?: boolean;
  cloneView(template: ViewTemplate, namespace: 'html' | 'svg', id: string | undefined, creations: Creations | undefined): ServerView;
}

const NO_RECORDS: readonly number[] = Object.freeze([]);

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
  const environment = getActiveEnvironment();
  const document = unnumberedDocument(environment.document) as Partial<ViewDocument>;
  if (document.cloneView === undefined) {
    throw new Error('auwla: this program was compiled for the server (`routedEnvironment: \'server\'`) and renders only there');
  }
  const creations = environment.creations;
  let id: string | undefined;
  if (creations !== undefined) {
    creations.cloned = true;
    id = creations.next();
    for (let fragment = 0; fragment < template.fragments; fragment++) creations.next();
  }
  return document.cloneView(template, namespace ?? 'html', id, creations);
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
  // The hole's text so far is the region's until its first write, as the anchor's was.
  const content = view.v[k];
  const region = new ViewRegion({ ...owner, namespace: view.n(k, owner.namespace ?? 'html') }, indexed, scopes?.[k] ?? undefined, typeof content === 'string' ? content : '');
  view.v[k] = region;
  return region;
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

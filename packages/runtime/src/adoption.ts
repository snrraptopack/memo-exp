/**
 * Adopting server HTML (`wiki/compiler/delivery.md`, "Adopting existing nodes").
 *
 * Every node a creation call returns (a template's clone, `createTextNode`, `createComment`,
 * `createElement`) gets a number, in the order the program asks for it. The program is the same
 * on the server and in the browser, so the numbers agree. The server writes `<!--[N-->` before
 * each such node. The browser detaches those nodes into a pool before the program runs, which
 * leaves every template's own nodes in the shape its clone would have, so the compiled walk
 * (`firstChild`, `nextSibling`) finds them. The program then runs as a client render, except
 * that creation N takes the server's node N when it has the expected shape, and puts it back
 * with its own insertions.
 *
 * So the result is always what a client render would build: where the two programs disagree,
 * a creation finds nothing that fits and makes a new node, and an unused server node is dropped.
 * Only reuse depends on agreement. Static text and attributes are reset to the template's, and
 * the program writes every dynamic value at creation, so stale server values cannot survive.
 */
import type { DocumentLike } from './environment';
import { getActiveEnvironment, runWithRenderEnvironment } from './kernel';
import {
  installAdoptionTemplateRuntime,
  preserveAdoptedAttribute,
  preserveAdoptedContent,
  setServerLeftovers,
  type ServerLeftovers,
} from './adoption-bridge';
import { createInPlace } from './in-place';
import { setInPlace } from './place-nodes';
import type { TemplateNode } from './markup';
import type { CreationScope } from './creation-scope';
import { HydrationMismatchError } from './hydration-error';

export interface Creations {
  /** The number of the next creation, under the region being built: `4`, or `4b1:0` inside one. */
  next(): string;
  /** Advances the counter by `count` without formatting an id (for primitive slots during adoption). */
  skip?(count: number): void;
  /** Runs `build` with its creations numbered under `scope`, from 0, and restores the numbering. */
  within<T>(scope: string, build: () => T): T;
  /** Takes the next number for a region, as `next` does, building its id only when it is read. */
  reserve?(): CreationScope;
  /** Server: remember a created node's number, to write it into the HTML. */
  note?(node: Node, id: string): void;
  /** Browser: the server's node for creation `id`, while adopting. */
  take?(id: string): Node | undefined;
  /** Browser: the node `take` gave for `id` was built differently, so a new one is made. */
  misfit?(id: string, node: Node): void;
  /** Browser (in-place adoption): server nodes still sitting in the DOM awaiting adoption. */
  readonly pooled?: ReadonlySet<Node>;
  /** Browser (in-place adoption): save scroll/media state before detaching a pooled subtree. */
  beforeDetach?(node: Node): void;
  /** Browser (in-place adoption): a server's node is the root of what the program builds now (`in-place.ts`). */
  claim?(node: Node): void;
  /** Browser (in-place adoption): a fragment that stands for a template's roots, which stay in the page (`in-place.ts`). */
  standFor?(nodes: readonly Node[]): Node | null;
  /** Set once a template is cloned: compiler output, whose HTML carries the numbers. */
  cloned: boolean;
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const RESOURCE_TAGS = new Set(['img', 'source', 'video', 'audio', 'iframe', 'embed', 'object']);
const RESOURCE_ATTRIBUTES = new Set(['src', 'srcset', 'sizes', 'poster', 'data']);

/**
 * Resource attributes on adopted media/image elements are deferred instead of stripped upfront:
 * removing `src` on an `<img>` immediately blanks/cancels the SSR image request per the HTML spec.
 * If the client writes the same value, the element is untouched; if not written, `adoptRoot` strips
 * it in `finally` so stale SSR attributes cannot survive.
 */
function shouldDeferAttributeRemoval(element: Element, name: string): boolean {
  return RESOURCE_TAGS.has(element.localName) && RESOURCE_ATTRIBUTES.has(name.toLowerCase());
}

/**
 * Numbering by region. A region (a conditional's branch, a list's row, a value slot's content)
 * takes one number where it is created, and its content is numbered under it whenever it is
 * built. So content the server builds late, such as a branch streamed once its data settles,
 * gets the numbers the browser gives it at once, and the numbers after it are not moved.
 */
export function numbering(): Pick<Creations, 'next' | 'skip' | 'within' | 'reserve'> {
  let prefix = '';
  let count = 0;
  return {
    next: () => prefix + count++,
    skip: (by: number) => { count += by; },
    reserve(this: Creations) {
      return new ReservedScope(this, prefix, count++);
    },
    within(scope, build) {
      const savedPrefix = prefix;
      const savedCount = count;
      prefix = `${scope}:`;
      count = 0;
      try {
        return build();
      } finally {
        prefix = savedPrefix;
        count = savedCount;
      }
    },
  };
}

/**
 * A region's number, taken now and written out only when read. Each text site of every row
 * reserves one (`reserveCreationScope`), and most never hold anything but text, so never read it.
 */
class ReservedScope implements CreationScope {
  #id: string | undefined;

  constructor(readonly creations: Creations, private readonly prefix: string, private readonly n: number) {}

  get id(): string {
    return this.#id ??= this.prefix + this.n;
  }
}

export { noteTemplate, serverCreations } from './adoption-server';

export { buildInScope, reserveCreationScope, type CreationScope } from './creation-scope';

/**
 * The document a numbered program creates through. Fragments count but are never written,
 * since inserting one moves its children out.
 */
export function numberedDocument(base: DocumentLike, creations: Creations): DocumentLike {
  installAdoptionTemplateRuntime({ unnumbered, adoptTemplate });
  const created = <T extends Node>(make: () => T, fits: (node: Node) => boolean): T => {
    const id = creations.next();
    const taken = creations.take?.(id);
    if (taken !== undefined) {
      if (fits(taken)) return taken as T;
      creations.misfit?.(id, taken);
    }
    const node = make();
    creations.note?.(node, id);
    return node;
  };

  const own: Partial<DocumentLike> = {
    createTextNode: (data) => created(() => base.createTextNode(data), (node) => {
      if (node.nodeType !== 3) return false;
      (node as Text).data = data;
      return true;
    }),
    createComment: (data) => created(() => base.createComment(data), (node) => {
      if (node.nodeType !== 8) return false;
      (node as Comment).data = data;
      return true;
    }),
    createElement: (tag) => created(() => base.createElement(tag), (node) => emptied(node, tag.toLowerCase(), false)),
    createElementNS: (namespace, tag) => created(
      () => base.createElementNS(namespace, tag),
      (node) => emptied(node, tag, namespace === SVG_NAMESPACE),
    ),
    createDocumentFragment: () => {
      creations.next();
      return base.createDocumentFragment();
    },
  };
  return new Proxy(base, {
    get(target, key) {
      if (key === UNNUMBERED) return base;
      if (Object.hasOwn(own, key)) return own[key as keyof DocumentLike];
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

const UNNUMBERED = Symbol('unnumbered document');

/**
 * The document under a numbered one. A template's own nodes are built through it: they are
 * not creations, and how many get built depends on what a cache already holds.
 */
export function unnumbered(document: DocumentLike): DocumentLike {
  return (document as unknown as Record<symbol, DocumentLike | undefined>)[UNNUMBERED] ?? document;
}

/** An element made by `createElement` starts empty: the program sets everything on it. */
function emptied(node: Node, tag: string, svg: boolean): boolean {
  if (!isElement(node, tag, svg)) return false;
  const element = node as Element;
  for (let index = element.attributes.length - 1; index >= 0; index--) {
    const name = element.attributes[index]!.name;
    if (shouldDeferAttributeRemoval(element, name)) {
      preserveAdoptedAttribute(element, name);
    } else {
      element.removeAttribute(name);
    }
  }
  while (element.firstChild !== null) element.removeChild(element.firstChild);
  return true;
}

function isElement(node: Node, tag: string, svg: boolean): boolean {
  return node.nodeType === 1 && (node as Element).localName === tag
    && ((node as Element).namespaceURI === SVG_NAMESPACE) === svg;
}

function takeTemplateNode(creations: Creations, at: string, root: TemplateNode): Node | undefined {
  const taken = creations.take!(at);
  if (taken !== undefined || (root !== '' && root !== null)) return taken;
  const document = unnumbered(getActiveEnvironment().document);
  return root === '' ? document.createTextNode('') : document.createComment('');
}

function fitAdoptedRoot(
  creations: Creations,
  node: Node | undefined,
  at: string,
  root: TemplateNode,
  namespace: 'html' | 'svg',
): node is Node {
  if (node === undefined) return false;
  if (fitTemplate(node, root, namespace, creations, at)) {
    creations.claim?.(node);
    return true;
  }
  if (creations.pooled !== undefined && node.parentNode !== null) {
    node.parentNode.removeChild(node);
  }
  creations.misfit?.(at, node);
  return false;
}

/**
 * Creation `id` of a template: the server's nodes when each has the template's shape, or null.
 * A template with several roots was a fragment, whose roots were numbered `id.0`, `id.1`, ….
 */
export function adoptTemplate(
  creations: Creations,
  id: string,
  roots: readonly TemplateNode[],
  namespace: 'html' | 'svg',
): Node | null {
  // Two roots leave no node to take. An empty text came as `<!--[id/-->`, since HTML cannot hold
  // it. A region's placeholder comment was removed by its region, which inserts before it and then
  // removes it, so the server wrote nothing. A new one is what the template has there. Before
  // 2026-12-11 the whole template was built again, and its other roots were reported as not created.
  if (roots.length === 1) {
    const root = roots[0]!;
    const node = takeTemplateNode(creations, id, root);
    return fitAdoptedRoot(creations, node, id, root, namespace) ? node : null;
  }
  const nodes: Node[] = [];
  for (let index = 0; index < roots.length; index++) {
    const at = `${id}.${index}`;
    const root = roots[index]!;
    const node = takeTemplateNode(creations, at, root);
    if (!fitAdoptedRoot(creations, node, at, root, namespace)) return null;
    nodes.push(node);
  }
  const standing = creations.standFor?.(nodes) ?? null;
  if (standing !== null) {
    // Compiled code walks the roots from the fragment's first child, right after this.
    Object.defineProperty(standing, 'firstChild', { value: nodes[0], configurable: true });
    linked.push(standing);
    for (let index = 1; index < nodes.length; index++) linkTo(nodes[index - 1]!, nodes[index]!);
    return standing;
  }
  const fragment = nodes[0]!.ownerDocument!.createDocumentFragment();
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    if (creations.beforeDetach !== undefined && node.parentNode !== null) creations.beforeDetach(node);
    fragment.appendChild(node);
  }
  return fragment;
}

function hasTemplateAttribute(attributes: readonly string[], name: string): boolean {
  for (let index = 0; index < attributes.length; index += 2) {
    if (attributes[index] === name) return true;
  }
  return false;
}

const EMPTY_ATTRS: readonly string[] = [];

function fitElementAttributes(element: Element, rawAttributes: readonly string[] | 0): void {
  const existing = element.attributes;
  const existingLength = existing.length;
  const attrs = rawAttributes === 0 ? EMPTY_ATTRS : rawAttributes;
  const expectedCount = attrs.length >>> 1;
  if (existingLength === expectedCount) {
    if (expectedCount === 0) return;
    if (expectedCount === 1) {
      const name = attrs[0]!;
      const value = attrs[1]!;
      if (name === 'class' && value !== '' && (element as HTMLElement).className === value) return;
      if (element.getAttribute(name) === value) return;
    } else {
      let exact = true;
      for (let index = 0; index < expectedCount; index++) {
        const attr = existing[index]!;
        if (attr.name !== attrs[index * 2] || attr.value !== attrs[index * 2 + 1]) {
          exact = false;
          break;
        }
      }
      if (exact) return;
    }
  }
  for (let index = existingLength - 1; index >= 0; index--) {
    const name = existing[index]!.name;
    if (!hasTemplateAttribute(attrs, name)) {
      if (shouldDeferAttributeRemoval(element, name)) preserveAdoptedAttribute(element, name);
      else element.removeAttribute(name);
    }
  }
  for (let index = 0; index < attrs.length; index += 2) {
    const name = attrs[index]!;
    const value = attrs[index + 1]!;
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
}

/**
 * The next child that is the template's own. Server nodes that wait for their creation stay where they are
 * when a slot's anchor is before them (`keep`): the slot finds them there (`place-nodes.ts`), and `adoptRoot`
 * removes what none took.
 */
function skipPooledNodes(
  element: Element,
  child: ChildNode | null,
  creations: Creations | undefined,
  keep: boolean,
  stopAtElement: boolean,
): ChildNode | null {
  while (child !== null) {
    const next = child.nextSibling;
    const pooled = creations?.pooled?.has(child) === true;
    if (!pooled && (!stopAtElement || child.nodeType === 1)) break;
    if (!pooled || !keep) {
      if (pooled) creations?.beforeDetach?.(child);
      element.removeChild(child);
    }
    child = next;
  }
  return child;
}

/** Anchors whose `nextSibling` is the template's for now (`linkTo`), and fragments that stand for its roots. */
const linked: Node[] = [];

/**
 * Compiled code reaches a template's nodes by `nextSibling`, right after it is cloned. Where a slot's content is
 * still between two of them, the first says that the second is next, until the next creation is asked for.
 */
function linkTo(previous: Node | null, next: Node): void {
  if (previous === null || previous.nextSibling === next) return;
  Object.defineProperty(previous, 'nextSibling', { value: next, configurable: true });
  linked.push(previous);
}

function unlink(): void {
  for (const node of linked as { nextSibling?: unknown; firstChild?: unknown }[]) {
    delete node.nextSibling;
    delete node.firstChild;
  }
  linked.length = 0;
}

/**
 * Brings a server node to the template's shape: static text and attributes as the template has
 * them, a text or comment the server did not keep made again, anything extra removed. False when
 * an element differs, since then the server built something else.
 *
 * An extra element goes to `creations.misfit` before it is removed. Every element a program
 * creates was pooled already, so one left inside a template's element is something else: content
 * changed after the server sent it (an extension, a proxy). Extra texts and comments are not:
 * the parser merges texts, and a slot's opening comment is not numbered. An element the template
 * gives no children may hold what an `innerHTML` property wrote, so its children are kept for that
 * property to compare (`setInnerHtml`).
 */
function fitTemplate(
  node: Node,
  template: TemplateNode,
  namespace: 'html' | 'svg',
  creations?: Creations,
  at?: string,
): boolean {
  if (template === null) {
    if (node.nodeType !== 8) return false;
    if ((node as Comment).data !== '') (node as Comment).data = '';
    return true;
  }
  if (typeof template === 'string') {
    if (node.nodeType !== 3) return false;
    if (template !== '' && (node as Text).data !== template) (node as Text).data = template;
    return true;
  }

  const tag = template[0];
  const own = tag === 'svg' ? 'svg' : namespace;
  if (!isElement(node, tag, own === 'svg')) return false;
  const element = node as Element;
  fitElementAttributes(element, template[1]);

  // A merged or missing text, or a removed comment, is made again in place.
  const pooled = creations?.pooled;
  const inner = tag === 'foreignObject' ? 'html' : own;
  let document: Document | null = null;
  let child = element.firstChild;
  /** The template's node before this one when it is a slot's anchor: what the server made for the slot is after it. */
  let slot: Node | null = null;
  for (let index = 2; index < template.length; index++) {
    const expected = template[index] as TemplateNode;
    if (expected !== null && typeof expected !== 'string') {
      child = skipPooledNodes(element, child, creations, slot !== null, true);
      if (tag === 'table' && child !== null) child = withoutImpliedWrapper(child as Element, expected[0]);
      if (child === null || !fitTemplate(child, expected, inner, creations, at)) return false;
      linkTo(slot, child);
      slot = null;
      child = child.nextSibling;
      continue;
    }

    const isSlot = expected === '' || expected === null;
    // Content for this slot, or for one beside it, stays where it is, after the anchor: the slot then moves the
    // anchor past its own (`placeNodes`). What is there for no slot goes.
    if (!isSlot || child === null || pooled?.has(child) !== true) {
      child = skipPooledNodes(element, child, creations, slot !== null, false);
    }
    let here: ChildNode;
    if (child !== null && child.nodeType === (expected === null ? 8 : 3) && pooled?.has(child) !== true) {
      here = child;
      const text = expected ?? '';
      if ((expected === null || text !== '') && (here as Comment | Text).data !== text) (here as Comment | Text).data = text;
      child = child.nextSibling;
    } else {
      document ??= element.ownerDocument;
      here = expected === null ? document.createComment('') : document.createTextNode(expected);
      element.insertBefore(here, child);
    }
    linkTo(slot, here);
    slot = isSlot ? here : null;
  }
  // A `<textarea>` holds its first value as a text, which its `value` takes over.
  if (child !== null && template.length === 2 && tag !== 'textarea' && preserveAdoptedContent(element)) return true;
  while (child !== null) {
    const next = child.nextSibling;
    if (pooled?.has(child) === true) {
      child = next;
      continue;
    }
    // The action setter recreates its own transport fields after adoption.
    if (child.nodeType === 1 && !(
      tag === 'form' && (child as Element).hasAttribute('data-aw-form-field')
    )) creations?.misfit?.(at!, child);
    element.removeChild(child);
    child = next;
  }
  return true;
}

/** The element the HTML parser puts around a row or column it finds straight in a `<table>`. */
const IMPLIED_IN_TABLE: Readonly<Record<string, string>> = { tr: 'tbody', col: 'colgroup' };

/**
 * A `<table><tr>` the program built parses as `<table><tbody><tr>`: the parser adds the wrapper
 * (and `<colgroup>` for a `<col>`), which the server cannot leave out of its HTML. When the template
 * wants a row where the parsed table has that wrapper, without attributes, the wrapper goes and its
 * children take its place. Returns the node now in the wrapper's place.
 */
function withoutImpliedWrapper(child: Element, expected: string): ChildNode | null {
  const wrapper = IMPLIED_IN_TABLE[expected];
  if (wrapper === undefined || child.localName !== wrapper || child.attributes.length > 0) return child;
  const first = child.firstChild ?? child.nextSibling;
  child.replaceWith(...child.childNodes);
  return first;
}

/**
 * A created row or column the server wrote straight in a `<table>`: its number is a comment, which
 * the parser keeps in the table, and the row goes into the `<tbody>` (or `<colgroup>`) the parser
 * opens after it, with every row after it up to the next section. The program built none of that
 * wrapper, so it goes and its children take its place, leaving the table as the server's program
 * built it: the row is the number's node again, and a static row after it is where the table's
 * template has it. Before 2026-12-12 the wrapper was pooled whole and the row taken out of it, so
 * the rows after it were dropped and made again, losing what was typed in them.
 *
 * A `<tbody>` or `<colgroup>` the program made parses the same, so the server marks its number
 * (`<!--[N^-->`, `server/src/view.ts`); `unmarked` is false for one. Returns the number's node.
 */
function withoutParsedWrapper(parent: Node, node: Node, unmarked: boolean): Node {
  // Only an element has a first child here; a text's name is undefined, which names no wrapper.
  const first = node.firstChild as Element | null;
  if (!unmarked || first === null || (parent as Element).localName !== 'table'
    || IMPLIED_IN_TABLE[first.localName] !== (node as Element).localName
    || (node as Element).attributes.length > 0) return node;
  (node as Element).replaceWith(...node.childNodes);
  return first;
}

/**
 * Detaches every numbered node in [start, end) into the pool, and those inside them, removing
 * the numbers. `<!--[N/-->` stands for a created node HTML cannot hold, such as an empty text:
 * that creation makes a new one. `<!--[N^-->` is a made table wrapper (`withoutParsedWrapper`).
 *
 * Siblings to remove are detached back-to-front (or in one `replaceChildren()` when the whole
 * element consists of numbered nodes and markers), avoiding O(N²) front-removal shifts on large lists.
 */
interface SiblingMarkerState {
  last: string;
  rowPrefix: string;
  rowIndex: number;
  rowSuffix: string;
}

function parseMarker(
  data: string,
  state: SiblingMarkerState,
  resolveBase: () => string,
): { id: string; endMark: string } | null {
  if (data === '.') {
    let id: string;
    if (state.rowIndex >= 0) {
      id = state.rowPrefix + (++state.rowIndex) + state.rowSuffix;
    } else {
      const m = NEXT_ROW.exec(state.last);
      if (m !== null) {
        state.rowPrefix = state.last.slice(0, m.index + 1);
        state.rowIndex = Number(m[1]) + 1;
        state.rowSuffix = m[2]!;
        id = state.rowPrefix + state.rowIndex + state.rowSuffix;
      } else {
        id = state.last;
      }
    }
    state.last = id;
    return { id, endMark: '' };
  }
  state.rowIndex = -1;
  const m = NUMBER.exec(data);
  if (m === null) return null;
  const id = (m[1] === '[' ? '' : resolveBase()) + m[2]! + (/[a-z]\d*$/.test(m[2]!) ? ':0' : '') + m[3]!;
  state.last = id;
  return { id, endMark: m[4]! };
}

/**
 * Collects every numbered creation in [start, end) into `pool` and removes marker comments.
 * When `pooled` is supplied (in-place adoption), nodes stay in the DOM and are recorded in `pooled`;
 * otherwise they are detached from the DOM back-to-front.
 */
export function collectCreations(
  start: Node | null,
  end: Node | null,
  pool: Map<string, Node>,
  base = '',
  pooled?: Set<Node>,
): void {
  if (start === null || start === end) return;
  const parent = start.parentNode;
  const doc = start.ownerDocument;
  if (parent === null || doc === null) return;

  const walker = doc.createTreeWalker(parent, 128 /* NodeFilter.SHOW_COMMENT */);
  walker.currentNode = start;

  const claimed = pooled ?? new Set<Node>();
  const pooledBases = new Map<Node, string>();
  let skippedPages: Set<Node> | null = null;
  let parentStates: Map<Node, SiblingMarkerState> | null = null;
  let lastParent: Node | null = null;
  let state: SiblingMarkerState = { last: '', rowPrefix: '', rowIndex: -1, rowSuffix: '' };
  const toRemove: Node[] = [];

  for (
    let current: Node | null = start.nodeType === 8 ? start : walker.nextNode();
    current !== null && current !== end;
    current = walker.nextNode()
  ) {
    const comment = current as Comment;
    if (claimed.has(comment)) continue;
    const commentParent = comment.parentNode;
    if (commentParent === null) continue;

    if (skippedPages !== null) {
      let insideSkipped = false;
      for (let ancestor: Node | null = commentParent; ancestor !== null && ancestor !== parent; ancestor = ancestor.parentNode) {
        if (skippedPages.has(ancestor)) { insideSkipped = true; break; }
      }
      if (insideSkipped) continue;
    }

    if (commentParent !== lastParent) {
      if (lastParent !== null && state.last !== '') (parentStates ??= new Map()).set(lastParent, state);
      state = parentStates?.get(commentParent) ?? { last: '', rowPrefix: '', rowIndex: -1, rowSuffix: '' };
      lastParent = commentParent;
    }

    const parsed = parseMarker(comment.data, state, () => {
      for (let ancestor: Node | null = commentParent; ancestor !== null && ancestor !== parent; ancestor = ancestor.parentNode) {
        const found = pooledBases.get(ancestor);
        if (found !== undefined) return found;
      }
      return base;
    });

    if (parsed !== null) {
      const page = isPageAnchor(comment.previousSibling);
      toRemove.push(comment);
      const stop = commentParent === parent ? end : null;
      const next = comment.nextSibling;
      if (parsed.endMark !== '/' && next !== null && next !== stop) {
        const created = withoutParsedWrapper(commentParent, next, parsed.endMark === '');
        claimed.add(created);
        if (pooled === undefined) toRemove.push(created);
        pool.set(parsed.id, created);
        if (page) {
          (skippedPages ??= new Set()).add(created);
        } else if (created.firstChild !== null) {
          const colon = parsed.id.lastIndexOf(':');
          pooledBases.set(created, colon === -1 ? '' : parsed.id.slice(0, colon + 1));
        }
      }
    }
  }

  for (let index = toRemove.length - 1; index >= 0; index--) {
    const target = toRemove[index]!;
    target.parentNode?.removeChild(target);
  }
}

const NUMBER = /^([[.])(\d[\da-z:]*)((?:\.\d+)?)([/^]?)$/;
const NEXT_ROW = /r(\d+)(v?:0)$/;

/** The anchor a value slot opens before a server page (`render-value.ts`, `writePage`). */
function isPageAnchor(node: Node | null): boolean {
  return node !== null && node.nodeType === 8 && (node as Comment).data === 'aw:page';
}

/**
 * Whether a root range holds numbered server HTML, which `adoptRoot` can take. A root whose
 * content starts with a value slot (a `Group`, a list) opens with that slot's anchors
 * (`aw:list`, `aw:value`), so the first numbered node can come after them. Before 2026-11-18
 * only the first node was looked at, and such a root was taken for the old compiler's HTML and
 * mounted again from nothing, asking again for a source that had failed on the server.
 */
export function carriesCreations(open: Node): boolean {
  for (let node = open.nextSibling; node !== null; node = node.nextSibling) {
    if (node.nodeType === 8 && /^[[.]\d/.test((node as Comment).data)) return true;
  }
  return false;
}

/** The parts of a CSS animation (`CSSAnimation`) adoption reads, without needing DOM types. */
interface RunningAnimation {
  readonly animationName?: unknown;
  readonly timeline: unknown;
  readonly effect: { readonly target?: Element | null; readonly pseudoElement?: string | null } | null;
  currentTime: unknown;
}

interface AnimatedDocument {
  readonly timeline?: unknown;
  getAnimations?(): RunningAnimation[];
}

/**
 * The CSS animations playing on the elements in [open, end], with how far each has run.
 * A detached element loses its CSS animations, and when it is put back the browser starts
 * them again from the beginning: the page the server painted animates once, then again as
 * the program adopts it. Animations on a scroll timeline follow the scroll rather than the
 * clock, so they resume by themselves and are left alone. A transition is not restarted by
 * the browser (the element simply arrives at its final style), so it needs nothing either.
 */
function rememberAnimations(open: Node, end: Node): () => void {
  const document = open.ownerDocument as unknown as AnimatedDocument | null;
  if (typeof document?.getAnimations !== 'function') return () => undefined;
  const inRange = (target: Node): boolean => (open.compareDocumentPosition(target) & 4) !== 0
    && (end.compareDocumentPosition(target) & 2) !== 0;
  // An element's animations of one name, by element, then by pseudo-element and name.
  const keyOf = (animation: RunningAnimation) => `${animation.effect?.pseudoElement ?? ''}|${String(animation.animationName)}`;
  const clocked = (animation: RunningAnimation): animation is RunningAnimation & { effect: { target: Element } } =>
    typeof animation.animationName === 'string' && animation.timeline === document.timeline
    && animation.effect?.target != null;

  const saved = new Map<Element, Map<string, number[]>>();
  for (const animation of document.getAnimations()) {
    if (!clocked(animation) || typeof animation.currentTime !== 'number' || !inRange(animation.effect.target)) continue;
    const target = animation.effect.target;
    const byKey = saved.get(target) ?? new Map<string, number[]>();
    saved.set(target, byKey);
    const times = byKey.get(keyOf(animation)) ?? [];
    byKey.set(keyOf(animation), times);
    times.push(animation.currentTime);
  }
  if (saved.size === 0) return () => undefined;

  return () => {
    // Reading the animations brings the page's style up to date, so the restarted ones exist.
    const taken = new Map<Element, Map<string, number>>();
    for (const animation of document.getAnimations!()) {
      if (!clocked(animation)) continue;
      const target = animation.effect.target;
      const times = saved.get(target)?.get(keyOf(animation));
      if (times === undefined || !target.isConnected) continue;
      const used = taken.get(target) ?? new Map<string, number>();
      taken.set(target, used);
      const index = used.get(keyOf(animation)) ?? 0;
      used.set(keyOf(animation), index + 1);
      const time = times[index];
      if (time !== undefined && animation.currentTime !== time) animation.currentTime = time;
    }
  };
}

type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function recordEditedControl(element: Element, edited: [FormControl, () => boolean, () => void, boolean][]): void {
  const tag = element.localName;
  if (tag === 'input') {
    const input = element as HTMLInputElement;
    if (input.type === 'checkbox' || input.type === 'radio') {
      const checked = input.checked;
      if (checked !== input.hasAttribute('checked')) edited.push([input, () => input.checked === checked, () => { input.checked = checked; }, true]);
    } else if (input.type !== 'file' && input.value !== (input.getAttribute('value') ?? '')) {
      const value = input.value;
      edited.push([input, () => input.value === value, () => { input.value = value; }, false]);
    }
  } else if (tag === 'textarea') {
    const area = element as HTMLTextAreaElement;
    const value = area.value;
    if (value !== (area.textContent ?? '')) edited.push([area, () => area.value === value, () => { area.value = value; }, false]);
  } else if (tag === 'select') {
    const select = element as HTMLSelectElement;
    const options = [...select.options];
    const chosen = options.map((option) => option.selected);
    const initial = options.map((option) => option.hasAttribute('selected'));
    if (!select.multiple && !initial.includes(true)) {
      const first = options.findIndex((option) => !option.disabled);
      if (first !== -1) initial[first] = true;
    }
    if (chosen.some((selected, index) => selected !== initial[index])) {
      const same = () => options.every((option, index) => option.selected === chosen[index]);
      edited.push([select, same, () => options.forEach((option, index) => { option.selected = chosen[index]!; }), true]);
    }
  }
}

function rememberBeforeDetach(
  open: Node,
  end: Node,
  inPlace: boolean,
): { restore: () => void; replayTyping: () => void; beforeDetach?: (node: Node) => void } {
  const restoreAnimations = rememberAnimations(open, end);
  const scrolled: [Element, number, number][] = [];
  const media: [HTMLMediaElement, number, boolean][] = [];
  const edited: [FormControl, () => boolean, () => void, boolean][] = [];

  const captureScroll = (element: Element): void => {
    const { scrollTop, scrollLeft } = element;
    if (scrollTop !== 0 || scrollLeft !== 0) scrolled.push([element, scrollTop, scrollLeft]);
  };
  const captureMedium = (medium: HTMLMediaElement): void => {
    media.push([medium, medium.currentTime, medium.paused]);
  };
  const captureTree = (node: Node | null, stop: Node | null): void => {
    for (; node !== null && node !== stop; node = node.nextSibling) {
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      captureScroll(element);
      const tag = element.localName;
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        recordEditedControl(element, edited);
      } else if (tag === 'video' || tag === 'audio') {
        captureMedium(element as HTMLMediaElement);
      }
      if (element.firstChild !== null) captureTree(element.firstChild, null);
    }
  };

  let beforeDetach: ((node: Node) => void) | undefined;
  if (inPlace) {
    const host = open.parentNode as Element | null;
    const controls = host !== null && typeof host.querySelectorAll === 'function'
      ? host.querySelectorAll('input,textarea,select')
      : null;
    if (controls !== null && controls.length > 0) {
      const wholeHost = host!.firstChild === open && host!.lastChild === end;
      for (let index = 0; index < controls.length; index++) {
        const control = controls[index]!;
        if (wholeHost || ((open.compareDocumentPosition(control) & 4) !== 0 && (end.compareDocumentPosition(control) & 2) !== 0)) {
          recordEditedControl(control, edited);
        }
      }
    }

    // Reading a position makes the browser lay the page out, and a node that leaves makes it do so again. So
    // the positions are read together, when the first node leaves. If none does, none is read.
    let unread: Element[] = [];
    for (let node = open.nextSibling; node !== null && node !== end; node = node.nextSibling) {
      if (node.nodeType === 1) unread.push(node as Element);
    }
    beforeDetach = (node) => {
      for (const element of unread) {
        captureScroll(element);
        element.querySelectorAll('*').forEach(captureScroll);
      }
      unread = [];
      if (node.nodeType !== 1) return;
      const element = node as Element;
      if (element.localName === 'video' || element.localName === 'audio') captureMedium(element as HTMLMediaElement);
      element.querySelectorAll<HTMLMediaElement>('video,audio').forEach(captureMedium);
    };
  } else {
    captureTree(open.nextSibling, end);
  }

  const restore = (): void => {
    for (let index = 0; index < scrolled.length; index++) {
      const [element, top, left] = scrolled[index]!;
      if (element.isConnected) element.scrollTo?.(left, top);
    }
    for (let index = 0; index < media.length; index++) {
      const [medium, time, paused] = media[index]!;
      if (!medium.isConnected) continue;
      if (medium.currentTime !== time) medium.currentTime = time;
      // `play` reports a refusal through its promise, which is the browser's to decide.
      if (!paused && medium.paused) void medium.play?.()?.catch?.(() => undefined);
    }
    restoreAnimations();
  };

  const replayTyping = (): void => {
    for (let index = 0; index < edited.length; index++) {
      const [control, same, put, choice] = edited[index]!;
      if (!control.isConnected) continue;
      if (!same()) put();
      const view = control.ownerDocument.defaultView;
      const Event = view?.Event ?? globalThis.Event;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      if (choice) control.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  return { restore, replayTyping, beforeDetach };
}

/**
 * Takes the server's nodes in [open, end] for the client render `render` runs, through a numbered
 * document. The markers and anything the pool does not hold leave the page first. Focus, the
 * window's scroll, elements' scroll and playing media survive the moment the nodes are detached,
 * and what the user typed is put back and reported (`rememberTyping`).
 *
 * Where the server built something else, `onMismatch` hears it once, after the render: a server
 * node a creation took but could not use, or one no creation asked for. The page is right either
 * way, since such a creation made its own node.
 */
export function adoptRoot<T>(
  open: Node,
  end: Node,
  render: () => T,
  onMismatch?: (error: HydrationMismatchError) => void,
  inPlace = false,
): T {
  const document = open.ownerDocument!;
  const focused = document.activeElement;
  const textControl = focused?.localName === 'input' || focused?.localName === 'textarea'
    ? focused as HTMLInputElement | HTMLTextAreaElement
    : undefined;
  const selectionStart = textControl?.selectionStart;
  const selectionEnd = textControl?.selectionEnd;
  const selectionDirection = textControl?.selectionDirection;
  const view = document.defaultView;
  const scroll = view === null ? null : [view.scrollX, view.scrollY] as const;
  const { restore, replayTyping, beforeDetach } = rememberBeforeDetach(open, end, inPlace);

  const pool = new Map<string, Node>();
  const pooled = inPlace ? new Set<Node>() : undefined;
  const parent = open.parentNode!;
  collectCreations(open.nextSibling, end, pool, '', pooled);
  for (let node: Node | null = open; node !== null;) {
    const next: Node | null = node === end ? null : node.nextSibling;
    if (pooled === undefined || !pooled.has(node)) {
      parent.removeChild(node);
    }
    node = next;
  }

  let adopting = true;
  /** The first server node a creation took and could not use. */
  let misfit: [string, Node] | null = null;
  const numbers = numbering();
  const staying = pooled === undefined ? null : createInPlace(pooled, unlink, beforeDetach!);
  const creations: Creations = {
    within: numbers.within,
    next() {
      unlink();
      return numbers.next();
    },
    skip(count) {
      unlink();
      numbers.skip!(count);
    },
    reserve() {
      unlink();
      return numbers.reserve!.call(creations);
    },
    cloned: false,
    pooled,
    beforeDetach,
    claim: staying?.claim,
    standFor: staying?.standFor,
    take(id) {
      if (!adopting) return undefined;
      const node = pool.get(id);
      if (node !== undefined) {
        pool.delete(id);
        pooled?.delete(node);
      }
      return node;
    },
    misfit(id, node) {
      misfit ??= [id, node];
    },
  };
  let rendered: T;
  let whole = false;
  let mismatch: HydrationMismatchError | null = null;
  const leftovers: ServerLeftovers = { attributes: new Map(), content: new Map() };
  const previousLeftovers = setServerLeftovers(leftovers);
  const previousInPlace = setInPlace(staying);
  try {
    rendered = runWithRenderEnvironment(
      { document: numberedDocument(getActiveEnvironment().document, creations), creations },
      render,
    );
    whole = true;
    mismatch = adoptionMismatch(misfit, pool);
  } finally {
    unlink();
    staying?.finish(whole);
    setInPlace(previousInPlace);
    // What the program did not write again is the server's alone.
    for (const [element, attrs] of leftovers.attributes) {
      for (const attr of attrs) element.removeAttribute(attr);
    }
    for (const [element, nodes] of leftovers.content) {
      for (const node of nodes) {
        if (node.parentNode === element) element.removeChild(node);
      }
    }
    setServerLeftovers(previousLeftovers);
    // Remove any unused in-place server nodes that no creation adopted.
    if (pooled !== undefined && pool.size > 0) {
      for (const unused of pool.values()) {
        unused.parentNode?.removeChild(unused);
      }
    }
    // Compiled code keeps the numbered document, and with it `take`: server nodes no creation
    // took must not stay reachable through it.
    adopting = false;
    pool.clear();
    pooled?.clear();
    misfit = null;
    // An element (nodeType 1), checked without a global `Element`, which a server has none of.
    if (focused != null && focused.nodeType === 1 && focused.isConnected && document.activeElement !== focused) {
      (focused as HTMLElement).focus?.({ preventScroll: true });
    }
    // A window at its start can't have moved, and asking would make the browser lay the page out.
    if (scroll !== null && (scroll[0] !== 0 || scroll[1] !== 0) && (view!.scrollX !== scroll[0] || view!.scrollY !== scroll[1])) {
      view!.scrollTo(scroll[0], scroll[1]);
    }
    restore();
  }
  // Only a finished render has the handlers that must hear what the user did.
  replayTyping();
  // Replaying an edited value can move the caret to the end.
  if (textControl?.isConnected && document.activeElement === textControl &&
    typeof selectionStart === 'number' && typeof selectionEnd === 'number') {
    textControl.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
  }
  if (mismatch !== null) onMismatch?.(mismatch);
  return rendered;
}

/** What the server built that the client render could not use, as one error, or null. */
function adoptionMismatch(misfit: readonly [string, Node] | null, unused: ReadonlyMap<string, Node>): HydrationMismatchError | null {
  if (misfit !== null) return new HydrationMismatchError(`creation ${misfit[0]}`, "the client's template", describe(misfit[1]));
  for (const [id, node] of unused) {
    return new HydrationMismatchError(`creation ${id}`, 'no node (the client did not create it)', describe(node));
  }
  return null;
}

function describe(node: Node): string {
  if (node.nodeType === 1) return `<${(node as Element).localName}>`;
  return node.nodeType === 3 ? `text "${(node as Text).data.slice(0, 40)}"` : `node of type ${node.nodeType}`;
}

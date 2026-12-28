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
import { installAdoptionTemplateRuntime, preserveAdoptedAttribute, setPreservedAdoptedAttributes } from './adoption-bridge';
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
function numbering(): Pick<Creations, 'next' | 'skip' | 'within' | 'reserve'> {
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

/** Numbers that only count, and remember each node's number for the server's HTML. */
export function serverCreations(ids: WeakMap<object, string>): Creations {
  installAdoptionTemplateRuntime({ unnumbered, adoptTemplate, noteTemplate });
  return {
    ...numbering(),
    cloned: false,
    note: (node, id) => { ids.set(node, id); },
  };
}

export { buildInScope, reserveCreationScope, type CreationScope } from './creation-scope';

/**
 * The document a numbered program creates through. Fragments count but are never written,
 * since inserting one moves its children out.
 */
export function numberedDocument(base: DocumentLike, creations: Creations): DocumentLike {
  installAdoptionTemplateRuntime({ unnumbered, adoptTemplate, noteTemplate });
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
  if (fitTemplate(node, root, namespace, creations, at)) return true;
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
  const fragment = nodes[0]!.ownerDocument!.createDocumentFragment();
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    if (creations.beforeDetach !== undefined && node.parentNode !== null) creations.beforeDetach(node);
    fragment.appendChild(node);
  }
  return fragment;
}

/** Server: number a template's clone, root by root when it is a fragment. */
export function noteTemplate(creations: Creations, id: string, clone: Node, roots: number): void {
  if (roots === 1) {
    creations.note!(clone, id);
    return;
  }
  let index = 0;
  for (let child = clone.firstChild; child !== null; child = child.nextSibling) creations.note!(child, `${id}.${index++}`);
}

function hasTemplateAttribute(attributes: readonly string[], name: string): boolean {
  for (let index = 0; index < attributes.length; index += 2) {
    if (attributes[index] === name) return true;
  }
  return false;
}

function fitElementAttributes(element: Element, rawAttributes: readonly string[] | 0): void {
  const existing = element.attributes;
  const existingLength = existing.length;
  if (rawAttributes === 0) {
    if (existingLength === 0) return;
    for (let index = existingLength - 1; index >= 0; index--) {
      const name = existing[index]!.name;
      if (shouldDeferAttributeRemoval(element, name)) {
        preserveAdoptedAttribute(element, name);
      } else {
        element.removeAttribute(name);
      }
    }
    return;
  }
  const expectedCount = rawAttributes.length >>> 1;
  // Fast path: server HTML emitted the exact template attributes in template order.
  if (existingLength === expectedCount) {
    let exact = true;
    for (let index = 0; index < expectedCount; index++) {
      const attr = existing[index]!;
      if (attr.name !== rawAttributes[index * 2] || attr.value !== rawAttributes[index * 2 + 1]) {
        exact = false;
        break;
      }
    }
    if (exact) return;
  }
  for (let index = existingLength - 1; index >= 0; index--) {
    const name = existing[index]!.name;
    if (!hasTemplateAttribute(rawAttributes, name)) {
      if (shouldDeferAttributeRemoval(element, name)) {
        preserveAdoptedAttribute(element, name);
      } else {
        element.removeAttribute(name);
      }
    }
  }
  for (let index = 0; index < rawAttributes.length; index += 2) {
    const name = rawAttributes[index]!;
    const value = rawAttributes[index + 1]!;
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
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
 * gives no children may hold what an `innerHTML` property wrote, so its children are not checked.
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
  const beforeDetach = creations?.beforeDetach;
  const inner = tag === 'foreignObject' ? 'html' : own;
  let document: Document | null = null;
  let child = element.firstChild;
  for (let index = 2; index < template.length; index++) {
    const expected = template[index] as TemplateNode;
    if (expected !== null && typeof expected !== 'string') {
      // A slot's opening comment (`aw:value`), a text its value wrote, or an in-place pooled
      // creation sitting before a static sibling is cleared so the compiled walk finds `expected`.
      while (child !== null && (child.nodeType !== 1 || pooled?.has(child) === true)) {
        const next = child.nextSibling;
        if (pooled?.has(child) === true) beforeDetach?.(child);
        element.removeChild(child);
        child = next;
      }
      if (tag === 'table' && child !== null) child = withoutImpliedWrapper(child as Element, expected[0]);
      if (child === null || !fitTemplate(child, expected, inner, creations, at)) return false;
      child = child.nextSibling;
      continue;
    }
    if (expected === null) {
      while (child !== null && pooled?.has(child) === true) {
        const next = child.nextSibling;
        beforeDetach?.(child);
        element.removeChild(child);
        child = next;
      }
      if (child !== null && child.nodeType === 8) {
        if ((child as Comment).data !== '') (child as Comment).data = '';
        child = child.nextSibling;
      } else {
        document ??= element.ownerDocument;
        element.insertBefore(document.createComment(''), child);
      }
    } else if (expected === '' && pooled !== undefined && index === template.length - 1 && child !== null && pooled.has(child)) {
      // Trailing dynamic slot whose remaining server siblings are all pooled creations (e.g. a
      // list's rows in `<main>`): insert the empty anchor right before them and keep them in place.
      let allPooled = true;
      for (let probe: ChildNode | null = child; probe !== null; probe = probe.nextSibling) {
        if (!pooled.has(probe)) {
          allPooled = false;
          break;
        }
      }
      if (allPooled) {
        document ??= element.ownerDocument;
        element.insertBefore(document.createTextNode(''), child);
        return true;
      }
      while (child !== null && pooled.has(child)) {
        const next: ChildNode | null = child.nextSibling;
        beforeDetach?.(child);
        element.removeChild(child);
        child = next;
      }
      if (child !== null && child.nodeType === 3) {
        child = child.nextSibling;
      } else {
        document ??= element.ownerDocument;
        element.insertBefore(document.createTextNode(''), child);
      }
    } else {
      if (pooled !== undefined) {
        while (child !== null && pooled.has(child)) {
          const next = child.nextSibling;
          beforeDetach?.(child);
          element.removeChild(child);
          child = next;
        }
      }
      if (child !== null && child.nodeType === 3) {
        // Leave dynamic text slots (`expected === ''`) intact so the immediate client write can
        // skip the DOM mutation when server text already matches; static text is reset if needed.
        if (expected !== '' && (child as Text).data !== expected) (child as Text).data = expected;
        child = child.nextSibling;
      } else {
        document ??= element.ownerDocument;
        element.insertBefore(document.createTextNode(expected), child);
      }
    }
  }
  while (child !== null) {
    const next = child.nextSibling;
    if (pooled?.has(child) === true) {
      beforeDetach?.(child);
      element.removeChild(child);
      child = next;
      continue;
    }
    // The action setter recreates its own transport fields after adoption.
    if (child.nodeType === 1 && template.length > 2 && !(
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
export function collectCreations(
  start: Node | null,
  end: Node | null,
  pool: Map<string, Node>,
  base = '',
  pooled?: Set<Node>,
): void {
  let node = start;
  /** The last number among these siblings, which `.` alone continues (`text-numbers.ts`, `NEXT_ROW`). */
  let last = '';
  let rowPrefix = '';
  let rowIndex = -1;
  let rowSuffix = '';
  let toRemove: Node[] | null = null;
  let keptAny = false;
  const parent = start !== null ? start.parentNode : null;

  while (node !== null && node !== end) {
    let next = node.nextSibling;
    if (node.nodeType === 8) {
      const data = (node as Comment).data;
      let id: string | null = null;
      let endMark = '';
      if (data === '.') {
        if (rowIndex >= 0) {
          id = rowPrefix + (++rowIndex) + rowSuffix;
        } else {
          const parsed = parseNextRow(last);
          if (parsed !== null) {
            rowPrefix = parsed[0];
            rowIndex = parsed[1] + 1;
            rowSuffix = parsed[2];
            id = rowPrefix + rowIndex + rowSuffix;
          } else {
            id = last;
          }
        }
      } else {
        rowIndex = -1;
        const parsed = parseNumberComment(data, base);
        if (parsed !== null) {
          id = parsed[0];
          endMark = parsed[1];
        }
      }
      if (id !== null) {
        last = id;
        // A server page's HTML (`content-region.ts`) is one creation; the numbers inside it are
        // its own render's, which this program's must not meet.
        const page = isPageAnchor(node.previousSibling);
        (toRemove ??= []).push(node);
        if (endMark !== '/' && next !== null && next !== end) {
          const created = withoutParsedWrapper(parent!, next, endMark === '');
          next = created.nextSibling;
          if (pooled !== undefined) {
            pooled.add(created);
            keptAny = true;
          } else {
            toRemove.push(created);
          }
          pool.set(id, created);
          if (!page && created.firstChild !== null) {
            const colon = id.lastIndexOf(':');
            collectCreations(created.firstChild, null, pool, colon === -1 ? '' : id.slice(0, colon + 1), pooled);
          }
        }
      } else {
        keptAny = true;
      }
    } else if (node.nodeType === 1) {
      keptAny = true;
      if (node.firstChild !== null) collectCreations(node.firstChild, null, pool, base, pooled);
    } else {
      keptAny = true;
    }
    node = next;
  }

  if (toRemove !== null && parent !== null) {
    if (!keptAny && end === null && parent.nodeType === 1) {
      (parent as Element).replaceChildren();
    } else {
      for (let index = toRemove.length - 1; index >= 0; index--) {
        const target = toRemove[index]!;
        if (target.parentNode === parent) parent.removeChild(target);
      }
    }
  }
}

function parseNextRow(last: string): readonly [prefix: string, index: number, suffix: string] | null {
  let suffixLen = 0;
  if (last.endsWith('v:0')) suffixLen = 3;
  else if (last.endsWith(':0')) suffixLen = 2;
  else return null;
  const digitsEnd = last.length - suffixLen;
  let pos = digitsEnd - 1;
  while (pos >= 0) {
    const code = last.charCodeAt(pos);
    if (code < 48 || code > 57) break;
    pos--;
  }
  if (pos === digitsEnd - 1 || pos < 0 || last.charCodeAt(pos) !== 114 /* 'r' */) return null;
  return [last.slice(0, pos + 1), Number(last.slice(pos + 1, digitsEnd)), last.slice(digitsEnd)];
}

/**
 * A creation's number from its comment, and what follows it (`/` or `^`), or null for another comment.
 * One that starts with `.` is written from the numbered element around it, whose region is `base`. Either
 * can leave out the `:0` of a region's first node. Matches `/^([[.])(\d[\da-z:]*)((?:\.\d+)?)([/^]?)$/`.
 */
function parseNumberComment(data: string, base: string): readonly [id: string, end: string] | null {
  const len = data.length;
  if (len < 2) return null;
  const first = data.charCodeAt(0);
  if (first !== 91 /* '[' */ && first !== 46 /* '.' */) return null;
  const second = data.charCodeAt(1);
  if (second < 48 || second > 57) return null;

  let endPos = len;
  let endMark = '';
  const lastCode = data.charCodeAt(len - 1);
  if (lastCode === 47 /* '/' */ || lastCode === 94 /* '^' */) {
    endMark = data[len - 1]!;
    endPos = len - 1;
  }

  // Parse `(\d[\da-z:]*)`
  let index = 2;
  let lastLetter = -1;
  while (index < endPos) {
    const code = data.charCodeAt(index);
    if ((code >= 48 && code <= 57) || code === 58 /* ':' */) {
      if (code === 58) lastLetter = -1;
      index++;
    } else if (code >= 97 && code <= 122) {
      lastLetter = index;
      index++;
    } else {
      break;
    }
  }
  const idEnd = index;

  // Optional `(?:\.\d+)?`
  if (index < endPos) {
    if (data.charCodeAt(index) !== 46 /* '.' */ || index + 1 >= endPos) return null;
    index++;
    while (index < endPos) {
      const code = data.charCodeAt(index);
      if (code < 48 || code > 57) return null;
      index++;
    }
  }

  const id = data.slice(1, idEnd);
  const dotPart = idEnd < endPos ? data.slice(idEnd, endPos) : '';
  const prefix = first === 91 ? '' : base;
  const implicitZero = lastLetter !== -1 ? ':0' : '';
  return [prefix + id + implicitZero + dotPart, endMark];
}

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

function captureScrollAndMedia(
  node: Node | null,
  stop: Node | null,
  scrolled: [Element, number, number][],
  media: [HTMLMediaElement, number, boolean][],
): void {
  for (; node !== null && node !== stop; node = node.nextSibling) {
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const scrollTop = element.scrollTop;
    const scrollLeft = element.scrollLeft;
    if (scrollTop !== 0 || scrollLeft !== 0) scrolled.push([element, scrollTop, scrollLeft]);
    const tag = element.localName;
    if (tag === 'video' || tag === 'audio') {
      const medium = element as HTMLMediaElement;
      media.push([medium, medium.currentTime, medium.paused]);
    }
    if (element.firstChild !== null) captureScrollAndMedia(element.firstChild, null, scrolled, media);
  }
}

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
    // With no `selected` attribute, a single select starts on its first enabled option.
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

/**
 * Single read-only pass before detaching server nodes: captures everything detaching loses
 * (scroll positions, playing media, CSS animations) AND any user typing/selections in form
 * controls. When `inPlace` is true, nodes stay connected unless explicitly detached, so
 * scroll/media are only captured lazily right before a subtree is actually detached, and
 * form controls are located via native `querySelectorAll('input,textarea,select')`.
 */
function rememberBeforeDetach(
  open: Node,
  end: Node,
  inPlace: boolean,
): { restore: () => void; replayTyping: () => void; beforeDetach?: (node: Node) => void } {
  const restoreAnimations = rememberAnimations(open, end);
  const scrolled: [Element, number, number][] = [];
  const media: [HTMLMediaElement, number, boolean][] = [];
  const edited: [FormControl, () => boolean, () => void, boolean][] = [];

  if (inPlace) {
    const host = open.parentNode as Element | null;
    if (host !== null && typeof host.querySelectorAll === 'function') {
      const controls = host.querySelectorAll('input,textarea,select');
      if (controls.length > 0) {
        const wholeHost = host.firstChild === open && host.lastChild === end;
        for (let index = 0; index < controls.length; index++) {
          const control = controls[index]!;
          if (wholeHost || ((open.compareDocumentPosition(control) & 4) !== 0 && (end.compareDocumentPosition(control) & 2) !== 0)) {
            recordEditedControl(control, edited);
          }
        }
      }
    }
  } else {
    const visit = (node: Node | null, stop: Node | null): void => {
      for (; node !== null && node !== stop; node = node.nextSibling) {
        if (node.nodeType !== 1) continue;
        const element = node as Element;
        const scrollTop = element.scrollTop;
        const scrollLeft = element.scrollLeft;
        if (scrollTop !== 0 || scrollLeft !== 0) scrolled.push([element, scrollTop, scrollLeft]);
        const tag = element.localName;
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
          recordEditedControl(element, edited);
        } else if (tag === 'video' || tag === 'audio') {
          const medium = element as HTMLMediaElement;
          media.push([medium, medium.currentTime, medium.paused]);
        }
        if (element.firstChild !== null) visit(element.firstChild, null);
      }
    };
    visit(open.nextSibling, end);
  }

  const beforeDetach = inPlace ? (node: Node): void => {
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const scrollTop = element.scrollTop;
    const scrollLeft = element.scrollLeft;
    if (scrollTop !== 0 || scrollLeft !== 0) scrolled.push([element, scrollTop, scrollLeft]);
    const tag = element.localName;
    if (tag === 'video' || tag === 'audio') {
      const medium = element as HTMLMediaElement;
      media.push([medium, medium.currentTime, medium.paused]);
    }
    if (element.firstChild !== null) captureScrollAndMedia(element.firstChild, null, scrolled, media);
  } : undefined;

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
  collectCreations(open.nextSibling, end, pool, '', pooled);
  const parent = open.parentNode!;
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
  const creations: Creations = {
    ...numbering(),
    cloned: false,
    pooled,
    beforeDetach,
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
  let mismatch: HydrationMismatchError | null = null;
  const preserved = new Map<Element, Set<string>>();
  const previousPreserved = setPreservedAdoptedAttributes(preserved);
  try {
    rendered = runWithRenderEnvironment(
      { document: numberedDocument(getActiveEnvironment().document, creations), creations },
      render,
    );
    mismatch = adoptionMismatch(misfit, pool);
  } finally {
    // Strip any deferred SSR resource attributes that the client render never re-affirmed.
    for (const [element, attrs] of preserved) {
      for (const attr of attrs) element.removeAttribute(attr);
    }
    preserved.clear();
    setPreservedAdoptedAttributes(previousPreserved);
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
    if (scroll !== null && (view!.scrollX !== scroll[0] || view!.scrollY !== scroll[1])) view!.scrollTo(scroll[0], scroll[1]);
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

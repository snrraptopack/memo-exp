/**
 * What every element of a page has in a browser, and that needs nothing of Lynx's but what the tree already does:
 * `append`, `children`, `dataset`, `toggleAttribute`, `classList.toggle`. An app's code, and a package's, uses them
 * without a thought. The tree itself (`native-tree.ts`) has what the runtime builds a page with, and these say the same
 * in the DOM's other words.
 *
 * **Where an element is** (`getBoundingClientRect`, `offsetWidth`) is asked of Lynx, which answers from its last layout.
 * A browser lays the page out anew for the question. That would be a flush in the middle of a handler, which a native
 * page does not survive (`flush.ts`). So what the same handler has just changed is not in the answer yet.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { markHandle } from '@auwla/runtime/client';
import { computedStyle } from '../window/computed-style';
import { moved, readOrigin, readTransform, type Rectangle } from '../window/transforms';
import { anyUnderway, pageLeftToGo } from './destination';
import { placeNow, type Place } from './measure';
import { wholeWithin } from '../layout/far-rows';
import { isFixed } from '../layout/fixed';
import type { NativeNode } from './native-tree';

const ELEMENT = 1;

/** The part of an element `dataset` is made of. */
export interface WithAttributes {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** An attribute's name for a key of `dataset`: `chatId` is `data-chat-id`. */
function dataAttribute(key: string): string {
  return `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** `element.dataset`: its `data-` attributes as an object's members. None of the app's data (`runtime/src/handles.ts`). */
export function datasetOf(element: WithAttributes): Record<string, string | undefined> {
  return markHandle(new Proxy({}, {
    get: (_target, key) => (typeof key === 'string' ? element.getAttribute(dataAttribute(key)) ?? undefined : undefined),
    has: (_target, key) => typeof key === 'string' && element.hasAttribute(dataAttribute(key)),
    set: (_target, key, value) => {
      element.setAttribute(dataAttribute(String(key)), String(value));
      return true;
    },
    deleteProperty: (_target, key) => {
      element.removeAttribute(dataAttribute(String(key)));
      return true;
    },
  }));
}

/** `element.classList`: the classes in its `class`, one by one. */
export class ClassList {
  constructor(private readonly element: { className: string }) {}

  private get names(): string[] {
    return this.element.className.split(/\s+/).filter((name) => name !== '');
  }

  /** Classes that are as they were are not written again: each write is work for the styles. */
  private write(names: readonly string[]): void {
    const now = [...new Set(names)];
    if (now.join(' ') !== this.names.join(' ')) {
      this.element.className = now.join(' ');
    }
  }

  get length(): number {
    return this.names.length;
  }

  contains(name: string): boolean {
    return this.names.includes(name);
  }

  add(...added: string[]): void {
    this.write([...this.names, ...added]);
  }

  remove(...removed: string[]): void {
    this.write(this.names.filter((name) => !removed.includes(name)));
  }

  /** Give it the class if it has it not, or take it. With `on`, the one or the other. Whether it has it now. */
  toggle(name: string, on = !this.contains(name)): boolean {
    if (on) {
      this.add(name);
    } else {
      this.remove(name);
    }
    return on;
  }

  /** Put `next` where `name` is. Whether it was there. */
  replace(name: string, next: string): boolean {
    const isThere = this.contains(name);
    if (isThere) {
      this.write(this.names.map((one) => (one === name ? next : one)));
    }
    return isThere;
  }

  [Symbol.iterator](): IterableIterator<string> {
    return this.names[Symbol.iterator]();
  }
}

/** Where an element is on the screen, as `getBoundingClientRect` gives it. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** A place with all that `getBoundingClientRect` says of it. */
export function boxAt({ left, top, width, height }: Rectangle): Box {
  return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height };
}

const NOWHERE: Place = { left: 0, top: 0, width: 0, height: 0 };

/** Where the page is laid out has nothing of what a `transform` does to it, in Lynx. This is the point it turns and grows about. */
function originOf(node: NativeNode, { left, top, width, height }: Place): readonly [number, number] {
  const [across, down] = readOrigin(node.style.getPropertyValue('transform-origin'), width, height) ?? [width / 2, height / 2];
  return [left + across, top + down];
}

/** What the `transform` of an element does to a place in it. */
type Move = (place: Rectangle) => Rectangle;

/** The moves of the elements around some that are asked for at once, each worked out only the first time. Undefined for one without. */
export type Moves = Map<NativeNode, Move | undefined>;

function moveOf(node: NativeNode): Move | undefined {
  const { element } = node;
  // As last shown, like the place. What the element's own `style` says may be of this moment (`computed-style.ts`).
  const transform = element === undefined || typeof __GetComputedStyleByKey !== 'function' ? '' : __GetComputedStyleByKey(element, 'transform');
  if (typeof transform !== 'string' || transform === '' || transform === 'none') {
    return undefined;
  }
  const laid = placeNow(element!) ?? NOWHERE;
  const matrix = readTransform(transform, laid.width, laid.height);
  return matrix === undefined ? undefined : (place) => moved(place, matrix, ...originOf(node, laid));
}

/** How far what is in `around` has still to move, until Lynx has scrolled it to where the app has sent it (`destination.ts`). */
function leftToGo(around: NativeNode): { readonly left: number; readonly top: number } {
  if (around.isPage) {
    return { left: 0, top: pageLeftToGo() };
  }
  const left = around.scrolling?.destination.left ?? 0;
  return around.scrolling?.isAcross === true ? { left, top: 0 } : { left: 0, top: left };
}

/**
 * Where `place`, that of `node` as it is laid out, is seen: moved by the `transform` of the node, and then of each around it.
 * What an element around it has been scrolled by, a line earlier, counts too.
 */
function seenAt(node: NativeNode, place: Place, moves: Moves): Rectangle {
  let seen: Rectangle = place;
  let goesAlong = anyUnderway();
  for (let around: NativeNode | null = node; around !== null; around = around.parentNode) {
    if (goesAlong) {
      if (around !== node) {
        const { left, top } = leftToGo(around);
        seen = { ...seen, left: seen.left - left, top: seen.top - top };
      }
      goesAlong = !isFixed(around);
    }
    if (!moves.has(around)) {
      moves.set(around, moveOf(around));
    }
    seen = moves.get(around)?.(seen) ?? seen;
  }
  return seen;
}

export abstract class ElementMembers implements WithAttributes {
  abstract readonly nodeType: number;
  abstract readonly localName: string;
  abstract readonly childNodes: NativeNode[];
  abstract readonly parentNode: NativeNode | null;
  abstract readonly isConnected: boolean;
  abstract readonly attributes: ReadonlyMap<string, string>;
  abstract className: string;
  abstract textContent: string;
  /** The Lynx element that has this one's edge and size. */
  protected abstract readonly measuredElement: ElementRef | undefined;

  abstract getAttribute(name: string): string | null;
  abstract hasAttribute(name: string): boolean;
  abstract setAttribute(name: string, value: string): void;
  abstract removeAttribute(name: string): void;
  abstract insertBefore(node: NativeNode, before: NativeNode | null): NativeNode;
  abstract removeChild(node: NativeNode): NativeNode;
  abstract readonly ownerDocument: { createTextNode(text: string): NativeNode };

  /** `nodes`, with a text for each string. */
  private nodesOf(nodes: readonly (NativeNode | string)[]): NativeNode[] {
    return nodes.map((node) => (typeof node === 'object' && node !== null ? node : this.ownerDocument.createTextNode(String(node))));
  }

  // ---- The elements around it, without the texts between them ----------------------------------

  /** A list as it is now, which does not follow what changes later. */
  get children(): NativeNode[] {
    wholeWithin(this as unknown as NativeNode, true);
    return this.childNodes.filter((child) => child.nodeType === ELEMENT);
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get firstElementChild(): NativeNode | null {
    return this.children[0] ?? null;
  }

  get lastElementChild(): NativeNode | null {
    return this.children[this.children.length - 1] ?? null;
  }

  get nextElementSibling(): NativeNode | null {
    return this.elementBeside(1);
  }

  get previousElementSibling(): NativeNode | null {
    return this.elementBeside(-1);
  }

  private elementBeside(step: 1 | -1): NativeNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    let at = siblings.indexOf(this as unknown as NativeNode) + step;
    while (siblings[at] !== undefined && siblings[at]!.nodeType !== ELEMENT) {
      at += step;
    }
    return siblings[at] ?? null;
  }

  hasChildNodes(): boolean {
    return this.childNodes.length > 0;
  }

  // ---- Putting nodes and texts in, and taking them out -----------------------------------------

  /** Put `nodes` last. */
  append(...nodes: (NativeNode | string)[]): void {
    for (const node of this.nodesOf(nodes)) {
      this.insertBefore(node, null);
    }
  }

  /** Put `nodes` first. */
  prepend(...nodes: (NativeNode | string)[]): void {
    const first = this.childNodes.find((child) => !nodes.includes(child)) ?? null;
    for (const node of this.nodesOf(nodes)) {
      this.insertBefore(node, first);
    }
  }

  /** Put `nodes` before this one. */
  before(...nodes: (NativeNode | string)[]): void {
    const parent = this.parentNode;
    if (parent === null) {
      return;
    }
    // This one may be among them, as in the DOM. Then they go before what follows them all.
    const self = this as unknown as NativeNode;
    const place = nodes.includes(self) ? this.siblingAfter(nodes) : self;
    for (const node of this.nodesOf(nodes)) {
      parent.insertBefore(node, place);
    }
  }

  /** The first sibling after this one that is not among `nodes`. */
  private siblingAfter(nodes: readonly (NativeNode | string)[]): NativeNode | null {
    const siblings = this.parentNode!.childNodes;
    const from = siblings.indexOf(this as unknown as NativeNode) + 1;
    return siblings.slice(from).find((node) => !nodes.includes(node)) ?? null;
  }

  /** Put `nodes` after this one. */
  after(...nodes: (NativeNode | string)[]): void {
    const parent = this.parentNode;
    if (parent === null) {
      return;
    }
    const place = this.siblingAfter(nodes);
    for (const node of this.nodesOf(nodes)) {
      parent.insertBefore(node, place);
    }
  }

  /**
   * Put `nodes` where this node is, and take it out. Compiled code marks the place of a small
   * component with an empty text, and puts the component's element there.
   */
  replaceWith(...nodes: (NativeNode | string)[]): void {
    const self = this as unknown as NativeNode;
    const parent = this.parentNode;
    if (parent === null) {
      return;
    }
    this.before(...nodes);
    if (!nodes.includes(self)) {
      parent.removeChild(self);
    }
  }

  /** Replace every child with `nodes`, as a list clearing itself does. */
  replaceChildren(...nodes: (NativeNode | string)[]): void {
    for (const child of [...this.childNodes]) {
      if (!nodes.includes(child)) {
        this.removeChild(child);
      }
    }
    this.append(...nodes);
  }

  /** Put `node` where `old` is. Gives `old`, which is out. */
  replaceChild(node: NativeNode, old: NativeNode): NativeNode {
    if (node !== old) {
      this.insertBefore(node, old);
      this.removeChild(old);
    }
    return old;
  }

  insertAdjacentElement(where: string, element: NativeNode): NativeNode | null {
    return this.insertAdjacent(where, element) ? element : null;
  }

  insertAdjacentText(where: string, text: string): void {
    this.insertAdjacent(where, text);
  }

  /** Whether there was such a place. */
  private insertAdjacent(where: string, node: NativeNode | string): boolean {
    switch (where.toLowerCase()) {
      case 'beforebegin':
        this.before(node);
        return this.parentNode !== null;
      case 'afterbegin':
        this.prepend(node);
        return true;
      case 'beforeend':
        this.append(node);
        return true;
      case 'afterend':
        this.after(node);
        return this.parentNode !== null;
      default:
        throw new SyntaxError(`auwla: "${where}" is no place beside an element. There are beforebegin, afterbegin, beforeend and afterend.`);
    }
  }

  // ---- Its attributes, in other words ----------------------------------------------------------

  hasAttributes(): boolean {
    return this.attributes.size > 0;
  }

  getAttributeNames(): string[] {
    return [...this.attributes.keys()];
  }

  /** Give it the attribute if it has it not, or take it. With `on`, the one or the other. Whether it has it now. */
  toggleAttribute(name: string, on = !this.hasAttribute(name)): boolean {
    if (!on) {
      this.removeAttribute(name);
    } else if (!this.hasAttribute(name)) {
      this.setAttribute(name, '');
    }
    return on;
  }

  get dataset(): Record<string, string | undefined> {
    return datasetOf(this);
  }

  get classList(): ClassList {
    return new ClassList(this);
  }

  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  set id(id: string) {
    this.setAttribute('id', id);
  }

  get title(): string {
    return this.getAttribute('title') ?? '';
  }

  set title(text: string) {
    this.setAttribute('title', text);
  }

  get hidden(): boolean {
    return this.hasAttribute('hidden');
  }

  set hidden(isHidden: boolean) {
    this.toggleAttribute('hidden', Boolean(isHidden));
  }

  get tabIndex(): number {
    return Number(this.getAttribute('tabindex') ?? (/^(?:a|button|input|select|textarea)$/.test(this.localName) ? 0 : -1));
  }

  set tabIndex(at: number) {
    this.setAttribute('tabindex', String(at));
  }

  get innerText(): string {
    return this.textContent;
  }

  set innerText(text: string) {
    this.textContent = text;
  }

  // ---- Where it is -----------------------------------------------------------------------------

  /** Where Lynx has laid it out, without what a `transform` does. All zeros for one that is on no page. */
  private get laidOut(): Place {
    const element = this.isConnected ? this.measuredElement : undefined;
    return (element === undefined ? undefined : placeNow(element)) ?? NOWHERE;
  }

  /** Where the element is seen, in pixels from the corner of the window, as last shown (above). */
  getBoundingClientRect(): Box {
    return this.boxIn(new Map());
  }

  /** The same, for one of many that are asked for at once: they share `moves`. */
  boxIn(moves: Moves): Box {
    const place = this.laidOut;
    return boxAt(place.width === 0 && place.height === 0 ? place : seenAt(this as unknown as NativeNode, place, moves));
  }

  getClientRects(): Box[] {
    return this.isConnected ? [this.getBoundingClientRect()] : [];
  }

  /** Its size in whole pixels, with its padding and its edge. A `transform` does not change it. */
  get offsetWidth(): number {
    return Math.round(this.laidOut.width);
  }

  get offsetHeight(): number {
    return Math.round(this.laidOut.height);
  }

  /** What `offsetLeft` and `offsetTop` count from. It is always the page, as Lynx does not say which elements have a `position`. */
  get offsetParent(): NativeNode | null {
    let node = this.parentNode;
    while (node?.parentNode != null) {
      node = node.parentNode;
    }
    return this.isConnected ? node : null;
  }

  get offsetLeft(): number {
    return Math.round(this.laidOut.left + this.scrolledAround('scrollLeft'));
  }

  get offsetTop(): number {
    return Math.round(this.laidOut.top + this.scrolledAround('scrollTop'));
  }

  /** How far all that is around it is scrolled, which moves it on the screen and not in the page. */
  private scrolledAround(side: 'scrollLeft' | 'scrollTop'): number {
    let far = side === 'scrollTop' ? (globalThis as { readonly scrollY?: number }).scrollY ?? 0 : 0;
    const isUnderway = anyUnderway();
    for (let node = this.parentNode; node !== null; node = node.parentNode) {
      far += node.isScrollable ? node[side] : 0;
      if (isUnderway) {
        // `laidOut` is where it is on the screen still.
        far -= leftToGo(node)[side === 'scrollTop' ? 'top' : 'left'];
      }
    }
    return far;
  }

  /** How thick its edge is on one side, in whole pixels. */
  private edge(side: 'top' | 'right' | 'bottom' | 'left'): number {
    return Math.round(parseFloat(computedStyle(this as unknown as NativeNode, `border-${side}-width`)) || 0);
  }

  get clientLeft(): number {
    return this.edge('left');
  }

  get clientTop(): number {
    return this.edge('top');
  }

  /** Its size within its edge. */
  get clientWidth(): number {
    return Math.max(0, this.offsetWidth - this.edge('left') - this.edge('right'));
  }

  get clientHeight(): number {
    return Math.max(0, this.offsetHeight - this.edge('top') - this.edge('bottom'));
  }

  /** The page's document when this is on the page, and otherwise the outermost node it is in. */
  getRootNode(): unknown {
    let node = this as unknown as NativeNode;
    while (node.parentNode !== null) {
      node = node.parentNode;
    }
    return this.isConnected ? this.ownerDocument : node;
  }

  isSameNode(other: unknown): boolean {
    return this === other;
  }

  /** Where `other` is beside this one, in the DOM's bits: before it is 2, after it 4, around it 8 more, within it 16 more. */
  compareDocumentPosition(other: NativeNode): number {
    const [mine, others] = [this as unknown as NativeNode, other].map((node) => {
      const path: NativeNode[] = [];
      for (let at: NativeNode | null = node; at !== null; at = at.parentNode) {
        path.unshift(at);
      }
      return path;
    }) as [NativeNode[], NativeNode[]];
    if (mine[0] !== others[0]) {
      // Not of one tree. A browser says the same each time, and which one comes first is its own choice.
      return 1 + 32 + 2;
    }
    let at = 0;
    while (mine[at] !== undefined && mine[at] === others[at]) {
      at++;
    }
    const [here, there] = [mine[at], others[at]];
    if (here === undefined || there === undefined) {
      return here === there ? 0 : here === undefined ? 4 + 16 : 2 + 8;
    }
    const siblings = mine[at - 1]!.childNodes;
    return siblings.indexOf(there) < siblings.indexOf(here) ? 2 : 4;
  }
}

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
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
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

/** `element.dataset`: its `data-` attributes as an object's members. */
export function datasetOf(element: WithAttributes): Record<string, string | undefined> {
  return new Proxy({}, {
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
  });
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

let hasToldOfNoAnswer = false;

/** Where Lynx has laid `element` out. All zeros when it has not yet, as for an element that is on no page. */
function boxOf(element: ElementRef | undefined): Box {
  let found: Partial<Box> = {};
  if (element !== undefined && !isDestroyed()) {
    let isAnswered = false;
    __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
      isAnswered = true;
      if (code === 0) {
        found = data as Partial<Box>;
      }
    });
    if (!isAnswered && !hasToldOfNoAnswer) {
      hasToldOfNoAnswer = true;
      console.warn('auwla: this device does not say at once where an element is, so getBoundingClientRect() gives zeros on it.');
    }
  }
  const { left = 0, top = 0, width = 0, height = 0 } = found;
  return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height };
}

export abstract class ElementMembers implements WithAttributes {
  abstract readonly nodeType: number;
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

  get innerText(): string {
    return this.textContent;
  }

  set innerText(text: string) {
    this.textContent = text;
  }

  // ---- Where it is -----------------------------------------------------------------------------

  /** Where the element is, in pixels from the corner of the window, as last shown (above). */
  getBoundingClientRect(): Box {
    return boxOf(this.isConnected ? this.measuredElement : undefined);
  }

  /** Its size in whole pixels, with its padding and its edge. */
  get offsetWidth(): number {
    return Math.round(this.getBoundingClientRect().width);
  }

  get offsetHeight(): number {
    return Math.round(this.getBoundingClientRect().height);
  }

  /** Lynx does not say how thick an edge is, so unlike in a browser these have it in them. */
  get clientWidth(): number {
    return this.offsetWidth;
  }

  get clientHeight(): number {
    return this.offsetHeight;
  }
}

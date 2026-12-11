/**
 * string-document.ts — Phase 4 Direct String-Writer Document Tier.
 *
 * Provides a lightweight DocumentLike implementation designed for ultra-fast
 * server rendering without allocating heavyweight DOM element trees.
 */

import type { DocumentLike } from '@auwla/runtime';
import { awaitsSubmitListener, noteSubmitListener } from './submit-guard';

const TEXT_ESCAPE = /[&<>]/;
const ATTRIBUTE_ESCAPE = /[&"<>]/;

// Most text and attribute values need no escaping; test once before paying
// for replacement passes.
export function escapeHtml(text: string): string {
  if (!TEXT_ESCAPE.test(text)) return text;
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeAttribute(value: string): string {
  if (!ATTRIBUTE_ESCAPE.test(value)) return value;
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * `<script>` and `<style>` hold raw text that ends only at their own end tag,
 * so entity escaping would corrupt them. Neutralize a forged end tag (and a
 * script `<!--`) with the language's own escape for `<`.
 */
export function rawText(tag: string, text: string): string {
  return tag === 'style'
    ? text.replace(/<(\/style)/gi, '\\3C $1')
    : text.replace(/<(\/script|!--)/gi, '\\u003C$1');
}

function optionValue(option: StringElement): string {
  return option.getAttribute('value') ??
    option.textContent.replace(/[\t\n\f\r ]+/g, ' ').trim();
}

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const INVALID_ATTRIBUTE_NAME = /[\0-\x20\x7F"'`/<> =]/u;
const INVALID_ELEMENT_NAME = /[\0-\x20\x7F"'`/<> =]/u;

export interface TagInfo {
  readonly tag: string;
  readonly isVoid: boolean;
}

// Tag vocabularies are small; validate and normalize each name once.
const TAG_INFO = new Map<string, TagInfo>();
const FOREIGN_TAG_INFO = new Map<string, TagInfo>();

/**
 * An element's name as HTML writes it. An HTML element's is lowercase. Any other namespace's (SVG,
 * MathML) keeps its case, as a browser's serializer writes it (`foreignObject`, `linearGradient`):
 * an HTML parser adjusts the known SVG names back, but a page is not always read by one.
 */
export function tagInfo(name: string, namespaceURI: string = HTML_NAMESPACE): TagInfo {
  const foreign = namespaceURI !== HTML_NAMESPACE;
  const known = foreign ? FOREIGN_TAG_INFO : TAG_INFO;
  let info = known.get(name);
  if (info === undefined) {
    if (name.length === 0 || INVALID_ELEMENT_NAME.test(name)) {
      throw new DOMException(`Invalid element name: ${JSON.stringify(name)}`, 'InvalidCharacterError');
    }
    const tag = foreign ? name : name.toLowerCase();
    // Void elements are HTML's: a foreign element always has an end tag.
    info = { tag, isVoid: !foreign && VOID_TAGS.has(tag) };
    known.set(name, info);
  }
  return info;
}

function assertAttributeName(name: string): string {
  if (name.length === 0 || INVALID_ATTRIBUTE_NAME.test(name)) {
    throw new DOMException(`Invalid attribute name: ${JSON.stringify(name)}`, 'InvalidCharacterError');
  }
  return name;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

export interface StringRenderableNode {
  nodeType: number;
  parentNode: StringRenderableNode | null;
  firstChild: StringRenderableNode | null;
  lastChild: StringRenderableNode | null;
  previousSibling: StringRenderableNode | null;
  nextSibling: StringRenderableNode | null;
  textContent: string | null;
  outerHTML?: string;
  appendChild(child: StringRenderableNode): StringRenderableNode;
  insertBefore(newNode: StringRenderableNode, referenceNode: StringRenderableNode | null): StringRenderableNode;
  removeChild(child: StringRenderableNode): StringRenderableNode;
  cloneNode(deep?: boolean): StringRenderableNode;
  toString(markers: boolean, initialTexts?: boolean): string;
}

/**
 * Children are an intrusive doubly linked list (DOM pointer shape), so
 * append, insert, and remove are O(1) and moving a fragment splices its whole
 * chain in one pass. Array-backed children made every list row insertion
 * O(N) in `indexOf`/`splice`/relink work, and large lists O(N²).
 */
export abstract class StringContainer {
  get ownerDocument(): StringDocument { return NODE_FACTORY; }

  remove(): void { this.parentNode?.removeChild(this as unknown as StringRenderableNode); }

  replaceChildren(...nodes: StringRenderableNode[]): void {
    this.clearChildren();
    for (const node of nodes) this.appendChild(node);
  }

  parentNode: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  firstChild: StringRenderableNode | null = null;
  lastChild: StringRenderableNode | null = null;

  get childNodes(): StringRenderableNode[] {
    const nodes: StringRenderableNode[] = [];
    for (let child = this.firstChild; child !== null; child = child.nextSibling) {
      nodes.push(child);
    }
    return nodes;
  }

  hasChildNodes(): boolean {
    return this.firstChild !== null;
  }

  appendChild(child: StringRenderableNode): StringRenderableNode {
    return this.insert(child, null);
  }

  insertBefore(newNode: StringRenderableNode, refNode: StringRenderableNode | null): StringRenderableNode {
    // An unowned reference appends rather than throwing NotFoundError.
    return this.insert(newNode, refNode !== null && refNode.parentNode === this.node ? refNode : null);
  }

  removeChild(child: StringRenderableNode): StringRenderableNode {
    if (child.parentNode === this.node) this.unlink(child);
    return child;
  }

  private get node(): StringRenderableNode {
    return this as unknown as StringRenderableNode;
  }

  protected clearChildren(): void {
    for (let child = this.firstChild; child !== null;) {
      const next = child.nextSibling;
      child.parentNode = child.previousSibling = child.nextSibling = null;
      child = next;
    }
    this.firstChild = this.lastChild = null;
  }

  private insert(node: StringRenderableNode, ref: StringRenderableNode | null): StringRenderableNode {
    if (node === ref || (node as unknown) === this) return node;
    if (node.nodeType === 11 /* FRAGMENT */) {
      this.spliceFragment(node as unknown as StringContainer, ref);
      return node;
    }
    if (node.parentNode !== null) node.parentNode.removeChild(node);
    const previous = ref === null ? this.lastChild : ref.previousSibling;
    node.parentNode = this as unknown as StringRenderableNode;
    node.previousSibling = previous;
    node.nextSibling = ref;
    if (previous === null) this.firstChild = node;
    else previous.nextSibling = node;
    if (ref === null) this.lastChild = node;
    else ref.previousSibling = node;
    return node;
  }

  private spliceFragment(fragment: StringContainer, ref: StringRenderableNode | null): void {
    const first = fragment.firstChild;
    const last = fragment.lastChild;
    if (first === null || last === null) return;
    const parent = this as unknown as StringRenderableNode;
    for (let child: StringRenderableNode | null = first; child !== null; child = child.nextSibling) {
      child.parentNode = parent;
    }
    fragment.firstChild = fragment.lastChild = null;
    const previous = ref === null ? this.lastChild : ref.previousSibling;
    first.previousSibling = previous;
    last.nextSibling = ref;
    if (previous === null) this.firstChild = first;
    else previous.nextSibling = first;
    if (ref === null) this.lastChild = last;
    else ref.previousSibling = last;
  }

  private unlink(child: StringRenderableNode): void {
    const previous = child.previousSibling;
    const next = child.nextSibling;
    if (previous === null) this.firstChild = next;
    else previous.nextSibling = next;
    if (next === null) this.lastChild = previous;
    else next.previousSibling = previous;
    child.parentNode = child.previousSibling = child.nextSibling = null;
  }
}

export class StringComment implements StringRenderableNode {
  get ownerDocument(): StringDocument { return NODE_FACTORY; }

  remove(): void { this.parentNode?.removeChild(this); }

  readonly nodeType = 8;
  parentNode: StringRenderableNode | null = null;
  firstChild: StringRenderableNode | null = null;
  lastChild: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  textContent = '';

  constructor(public data: string) {}

  appendChild(child: StringRenderableNode): StringRenderableNode {
    return child;
  }

  insertBefore(node: StringRenderableNode): StringRenderableNode {
    return node;
  }

  removeChild(child: StringRenderableNode): StringRenderableNode {
    return child;
  }

  cloneNode(): StringRenderableNode {
    return new StringComment(this.data);
  }

  toString(markers: boolean, initialBindings = false): string {
    const initial = /^(?:aw:initial:(?:when|list):\d+:\d+|\/aw:initial:(?:when|list))$/.test(this.data);
    if (!(initial ? initialBindings : markers) || this.data.includes('-->') || this.data.endsWith('-')) return numbered(this, '');
    return numbered(this, `<!--${this.data}-->`);
  }
}

export class StringText implements StringRenderableNode {
  get ownerDocument(): StringDocument { return NODE_FACTORY; }

  remove(): void { this.parentNode?.removeChild(this); }

  readonly nodeType = 3;
  parentNode: StringRenderableNode | null = null;
  firstChild: StringRenderableNode | null = null;
  lastChild: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  private _value: string;

  constructor(initial = '') {
    this._value = initial;
  }

  get textContent(): string {
    return this._value;
  }

  set textContent(v: string) {
    this._value = v;
  }

  get data(): string {
    return this._value;
  }

  set data(v: string) {
    this._value = v;
  }

  appendChild(child: StringRenderableNode): StringRenderableNode {
    return child;
  }

  insertBefore(node: StringRenderableNode): StringRenderableNode {
    return node;
  }

  removeChild(child: StringRenderableNode): StringRenderableNode {
    return child;
  }

  cloneNode(): StringRenderableNode {
    return new StringText(this._value);
  }

  toString(_markers = false, initialTexts = false): string {
    const value = this._value ?? '';
    if (creationIds?.has(this)) return numbered(this, escapeHtml(value));
    return initialTexts && value === '' ? '<!--aw:empty-->' : escapeHtml(value);
  }
}

/**
 * How many listeners have been added, in this process. A listener does nothing on a server, but one
 * existing means the page needs a browser program, which the compiler asks when it builds a page.
 */
let eventListeners = 0;

/**
 * Creation numbers of the nodes being written (`runtime/src/adoption.ts`): `<!--[N-->` goes before
 * creation N, so a browser can take that node for it. A node HTML cannot hold, such as an empty
 * text, is written `<!--[N/-->`, and the browser makes it again.
 */
let creationIds: WeakMap<object, string> | null = null;

/** Serializes with each created node's number in front of it. */
export function writeCreations<T>(ids: WeakMap<object, string>, write: () => T): T {
  const previous = creationIds;
  creationIds = ids;
  try {
    return write();
  } finally {
    creationIds = previous;
  }
}

/** Whether creation numbers are being written now (`writeCreations`); a view writes its own then. */
export function writingCreations(): boolean {
  return creationIds !== null;
}

/** The number in front of a node, around what it serializes to. */
export function numbered(node: object, html: string): string {
  const id = creationIds?.get(node);
  if (id === undefined) return html;
  return html === '' ? `<!--[${id}/-->` : `<!--[${id}-->${html}`;
}
export function noteEventListeners(): number {
  return eventListeners;
}

export class StringElement extends StringContainer implements StringRenderableNode {
  readonly nodeType = 1;

  className = '';
  innerHTML?: string;

  private readonly info: TagInfo;
  // Most elements carry neither attributes nor inline style; allocate lazily.
  private ownAttributes: Map<string, string> | null = null;
  private ownStyle: (Record<string, string> & { cssText?: string }) | null = null;
  /** A `<select>` value has no attribute; it selects a descendant option. */
  private selectValue: string | undefined;
  private selectedBySelect: boolean | undefined;

  constructor(public readonly tagName: string, public readonly namespaceURI: string = HTML_NAMESPACE) {
    super();
    this.info = tagInfo(tagName, namespaceURI);
  }

  get attributes(): Map<string, string> {
    return this.ownAttributes ??= new Map();
  }

  get style(): Record<string, string> & { cssText?: string } {
    return this.ownStyle ??= {};
  }

  set style(value: Record<string, string> & { cssText?: string }) {
    this.ownStyle = value;
  }

  get textContent(): string {
    let text = '';
    for (let child = this.firstChild; child !== null; child = child.nextSibling) {
      text += child.textContent ?? '';
    }
    return text;
  }

  set textContent(text: string) {
    this.clearChildren();
    this.childrenReplaced = true;
    if (text !== '') {
      this.appendChild(new StringText(text));
    }
  }

  /**
   * Whether `textContent` replaced the children. A view's element record then writes its own
   * children instead of its template's (`view.ts`), as a browser element's would be replaced.
   */
  childrenReplaced = false;

  setAttribute(name: string, value: string): void {
    assertAttributeName(name);
    // HTML attribute names are case-insensitive; foreign (SVG/MathML) names
    // such as `viewBox` are not.
    this.attributes.set(this.isHtml ? name.toLowerCase() : name, String(value));
  }

  private get isHtml(): boolean {
    return this.namespaceURI === HTML_NAMESPACE;
  }

  setAttributeNS(_namespace: string | null, qualifiedName: string, value: string): void {
    this.setAttribute(qualifiedName, value);
  }

  getAttribute(name: string): string | null {
    if (name.length === 0 || INVALID_ATTRIBUTE_NAME.test(name)) return null;
    return this.ownAttributes?.get(this.isHtml ? name.toLowerCase() : name) ?? null;
  }

  removeAttribute(name: string): void {
    if (name.length === 0 || INVALID_ATTRIBUTE_NAME.test(name)) return;
    this.ownAttributes?.delete(this.isHtml ? name.toLowerCase() : name);
  }

  hasAttribute(name: string): boolean {
    if (name.length === 0 || INVALID_ATTRIBUTE_NAME.test(name)) return false;
    return this.ownAttributes?.has(this.isHtml ? name.toLowerCase() : name) ?? false;
  }

  /**
   * Compiled JSX lowers form state (`value`, `checked`, `disabled`, ...) to
   * property writes. A string element has no live state to hold them, so
   * reflect them into serialized attributes exactly like the LinkeDOM tier
   * (whose renderer also syncs non-reflecting booleans such as `checked`).
   */
  get value(): string {
    const tag = this.info.tag;
    if (tag === 'textarea') return this.textContent;
    if (tag === 'select') return this.selectValue ?? '';
    return this.getAttribute('value') ?? '';
  }

  set value(value: unknown) {
    const text = value == null ? '' : String(value);
    const tag = this.info.tag;
    if (tag === 'textarea') this.textContent = text;
    else if (tag === 'select') this.selectValue = text;
    else this.setAttribute('value', text);
  }

  /** Like the browser, the first option whose value matches is selected. */
  private selectOptions(value: string, matched = false): boolean {
    for (let child = this.firstChild; child !== null; child = child.nextSibling) {
      if (!(child instanceof StringElement)) continue;
      if (child.info.tag === 'optgroup') {
        matched = child.selectOptions(value, matched);
      } else if (child.info.tag === 'option') {
        child.selectedBySelect = !matched && optionValue(child) === value;
        matched ||= child.selectedBySelect;
      }
    }
    return matched;
  }

  get tabIndex(): number {
    return Number(this.getAttribute('tabindex') ?? -1);
  }

  set tabIndex(value: unknown) {
    this.setAttribute('tabindex', String(value));
  }

  addEventListener(type?: string): void {
    eventListeners++;
    if (type === 'submit') noteSubmitListener(this);
  }
  removeEventListener(): void {}

  cloneNode(deep = false): StringRenderableNode {
    const clone = new StringElement(this.tagName, this.namespaceURI);
    clone.className = this.className;
    if (this.ownStyle !== null) clone.ownStyle = { ...this.ownStyle };
    clone.innerHTML = this.innerHTML;
    clone.selectValue = this.selectValue;
    if (this.ownAttributes !== null && this.ownAttributes.size > 0) {
      clone.ownAttributes = new Map(this.ownAttributes);
    }
    if (deep) {
      for (let child = this.firstChild; child !== null; child = child.nextSibling) {
        clone.appendChild(child.cloneNode(true));
      }
    }
    return clone;
  }

  override toString(markers: boolean, initialTexts = false): string {
    return numbered(this, this.ownHtml(markers, initialTexts));
  }

  /** The value a `<select>` was given, which selects its first matching option. */
  get selectedValue(): string | undefined {
    return this.selectValue;
  }

  /** Normalized tag name and whether it is void. */
  get tag(): TagInfo {
    return this.info;
  }

  /**
   * The start tag. `selected` is what a `<select>` above decided for an option: its own
   * `selected` attribute then gives way to it. A view's element record writes its tag here,
   * around the children its template gives (`view.ts`).
   */
  openTag(markers: boolean, selected: boolean | undefined = this.selectedBySelect): string {
    const tag = this.info.tag;
    const className = this.className;
    const cssText = this.ownStyle?.cssText;
    let out = '<' + tag;

    if (className !== '') {
      out += ' class="' + escapeAttribute(className) + '"';
    }
    if (cssText) {
      out += ' style="' + escapeAttribute(cssText) + '"';
    }
    const guarded = markers && tag === 'form' && awaitsSubmitListener(this);
    if (this.ownAttributes !== null) {
      for (const [key, val] of this.ownAttributes) {
        if (guarded && key === 'method') continue;
        if (key === 'class' && className !== '') continue;
        if (key === 'style' && cssText) continue;
        if (key === 'selected' && selected !== undefined) continue;
        out += val === '' ? ' ' + key : ' ' + key + '="' + escapeAttribute(val) + '"';
      }
    }
    if (selected === true) out += ' selected';
    if (guarded) out += ' method="dialog"';
    return out + '>';
  }

  private ownHtml(markers: boolean, initialTexts: boolean): string {
    const tag = this.info.tag;
    let out = this.openTag(markers);

    if (this.info.isVoid && this.firstChild === null) return out;
    if (tag === 'select' && this.selectValue !== undefined) this.selectOptions(this.selectValue);

    if (this.innerHTML !== undefined) {
      out += this.innerHTML;
    } else if (tag === 'script' || tag === 'style') {
      out += rawText(tag, this.textContent);
    } else {
      for (let child = this.firstChild; child !== null; child = child.nextSibling) {
        out += child.toString(markers, initialTexts);
      }
    }
    return out + '</' + tag + '>';
  }
}

export class StringFragment extends StringContainer implements StringRenderableNode {
  readonly nodeType = 11;
  textContent: string | null = null;

  cloneNode(deep = false): StringRenderableNode {
    const clone = new StringFragment();
    if (deep) {
      for (let child = this.firstChild; child !== null; child = child.nextSibling) {
        clone.appendChild(child.cloneNode(true));
      }
    }
    return clone;
  }

  override toString(markers: boolean, initialTexts = false): string {
    let out = '';
    for (let child = this.firstChild; child !== null; child = child.nextSibling) {
      out += child.toString(markers, initialTexts);
    }
    return out;
  }
}

/**
 * One retained leaf extent, with no interior server nodes. The compiler owns
 * escaping and the writer closure reads already-evaluated slot snapshots.
 * List anchors and reconciliation still use the ordinary pointer operations.
 */
class StringHtmlChunk extends StringContainer implements StringRenderableNode {
  readonly nodeType = 1;
  textContent: string | null = null;

  constructor(private readonly write: () => string) { super(); }

  cloneNode(): StringRenderableNode {
    const snapshot = this.write();
    return new StringHtmlChunk(() => snapshot);
  }

  // A server page's HTML is a numbered creation (`runtime/src/content-region.ts`).
  override toString(): string { return numbered(this, this.write()); }
}

const HTML_WRITER: NonNullable<DocumentLike['htmlWriter']> = Object.freeze({
  create: (write: () => string) => new StringHtmlChunk(write) as unknown as Node,
  text: escapeHtml,
  classAttribute: (value: string) => value === '' ? '' : ' class="' + escapeAttribute(value) + '"',
});
// The retained writer and node serializer give empty bindings the same address.
const INITIAL_HTML_WRITER: NonNullable<DocumentLike['htmlWriter']> = Object.freeze({
  ...HTML_WRITER,
  text: (value: string) => value === '' ? '<!--aw:empty-->' : escapeHtml(value),
});

const REFLECTED_BOOLEANS: ReadonlyArray<readonly [property: string, attribute: string]> = [
  ['checked', 'checked'],
  ['disabled', 'disabled'],
  ['selected', 'selected'],
  ['readOnly', 'readonly'],
  ['multiple', 'multiple'],
  ['required', 'required'],
  ['open', 'open'],
  ['hidden', 'hidden'],
  ['muted', 'muted'],
  ['controls', 'controls'],
  ['loop', 'loop'],
  ['autoFocus', 'autofocus'],
  ['autoPlay', 'autoplay'],
];

for (const [property, attribute] of REFLECTED_BOOLEANS) {
  Object.defineProperty(StringElement.prototype, property, {
    configurable: true,
    get(this: StringElement) {
      return this.hasAttribute(attribute);
    },
    set(this: StringElement, value: unknown) {
      if (value) this.setAttribute(attribute, '');
      else this.removeAttribute(attribute);
    },
  });
}

export class StringDocument implements DocumentLike {
  htmlWriter = HTML_WRITER;

  useInitialBindings(): void { this.htmlWriter = INITIAL_HTML_WRITER; }

  createComment(data: string): Comment {
    return new StringComment(data) as unknown as Comment;
  }

  createElement(tagName: string): Element {
    return new StringElement(tagName) as unknown as Element;
  }

  createElementNS(namespaceURI: string, qualifiedName: string): Element {
    return new StringElement(qualifiedName, namespaceURI) as unknown as Element;
  }

  createTextNode(data: string): Text {
    return new StringText(data) as unknown as Text;
  }

  createDocumentFragment(): DocumentFragment {
    return new StringFragment() as unknown as DocumentFragment;
  }

  getElementById(): Element | null {
    return null;
  }
}

/**
 * What `node.ownerDocument` answers. Creating a node depends on no document state, so one is shared,
 * and a node needs no field for it: the runtime asks only while inserting list rows and value anchors.
 */
const NODE_FACTORY = new StringDocument();

export function stringNodeFactory(): StringDocument {
  return NODE_FACTORY;
}


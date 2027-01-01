/**
 * element-record.ts — what an element of a server view holds that its template does not
 * (`wiki/compiler/server-html.md`).
 *
 * A template's element with a dynamic site gets a record (`view.ts`, `e(k)`), which the browser's
 * own setters write: `setAttributeValue`, `setClassAttribute`, `patchDomProps`, `setFormAction`.
 * So attribute, class, style and property rules have one implementation for both sides. The record
 * answers the part of the Element API those setters use, and writes its start tag. Its children are
 * its template's, which the view writes; the record holds only what replaces them (`textContent`,
 * `innerHTML`) and what a program appends after them (a native form's hidden fields, records too).
 *
 * The text and attribute escaping, tag names and void elements every server writer shares are here.
 */
import { awaitsSubmitListener, noteSubmitListener } from './submit-guard';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const INVALID_ATTRIBUTE_NAME = /[\0-\x20\x7F"'`/<> =]/u;
const INVALID_ELEMENT_NAME = /[\0-\x20\x7F"'`/<> =]/u;

const TEXT_ESCAPE = /[&<>]/;
const ATTRIBUTE_ESCAPE = /[&"<>]/;

// Most text and attribute values need no escaping; `.test()` scans in C++ SIMD without
// allocating a RegExp match array on dirty strings, staying fast on both Node/V8 and Bun/JSC.
export function escapeHtml(text: string): string {
  if (!TEXT_ESCAPE.test(text)) return text;
  const len = text.length;
  let last = 0;
  let out = '';
  for (let i = 0; i < len; i++) {
    let escaped: string;
    switch (text.charCodeAt(i)) {
      case 38: escaped = '&amp;'; break;
      case 60: escaped = '&lt;'; break;
      case 62: escaped = '&gt;'; break;
      default: continue;
    }
    if (last !== i) out += text.slice(last, i);
    out += escaped;
    last = i + 1;
  }
  return last < len ? out + text.slice(last) : out;
}

export function escapeAttribute(value: string): string {
  if (!ATTRIBUTE_ESCAPE.test(value)) return value;
  const len = value.length;
  let last = 0;
  let out = '';
  for (let i = 0; i < len; i++) {
    let escaped: string;
    switch (value.charCodeAt(i)) {
      case 38: escaped = '&amp;'; break;
      case 34: escaped = '&quot;'; break;
      case 60: escaped = '&lt;'; break;
      case 62: escaped = '&gt;'; break;
      default: continue;
    }
    if (last !== i) out += value.slice(last, i);
    out += escaped;
    last = i + 1;
  }
  return last < len ? out + value.slice(last) : out;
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

export interface TagInfo {
  readonly tag: string;
  readonly isVoid: boolean;
  /** The start tag with no attribute, made once: most records print it (`openTag`). */
  readonly open: string;
}

// Tag vocabularies are small; validate and normalize each name once.
const TAG_INFO = new Map<string, TagInfo>();
const FOREIGN_TAG_INFO = new Map<string, TagInfo>();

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
    info = { tag, isVoid: !foreign && VOID_TAGS.has(tag), open: '<' + tag + '>' };
    known.set(name, info);
  }
  return info;
}

const VALID_HTML_ATTR_NAME = new Map<string, string>();
const VALID_FOREIGN_ATTR_NAME = new Set<string>();
const ATTR_NAME_CACHE_LIMIT = 512;

function normalizeHtmlAttributeName(name: string): string {
  const cached = VALID_HTML_ATTR_NAME.get(name);
  if (cached !== undefined) return cached;
  assertAttributeName(name);
  const lower = name.toLowerCase();
  if (VALID_HTML_ATTR_NAME.size < ATTR_NAME_CACHE_LIMIT) VALID_HTML_ATTR_NAME.set(name, lower);
  return lower;
}

function validateForeignAttributeName(name: string): string {
  if (VALID_FOREIGN_ATTR_NAME.has(name)) return name;
  assertAttributeName(name);
  if (VALID_FOREIGN_ATTR_NAME.size < ATTR_NAME_CACHE_LIMIT) VALID_FOREIGN_ATTR_NAME.add(name);
  return name;
}

/**
 * Pre-validates and normalizes static template `[name, value, ...]` attribute pairs once per
 * template hole so `Plan.element(k)` can seed `ViewElement` with a flat array slice instead of
 * allocating a `Map` and re-normalizing static attribute names on every request.
 */
export function normalizeAttributePairs(statics: readonly string[], namespaceURI: string = HTML_NAMESPACE): string[] {
  const isHtml = namespaceURI === HTML_NAMESPACE;
  const out: string[] = [];
  for (let index = 0; index < statics.length; index += 2) {
    const raw = statics[index]!;
    const key = isHtml ? normalizeHtmlAttributeName(raw) : validateForeignAttributeName(raw);
    const val = String(statics[index + 1]!);
    let found = false;
    for (let i = 0; i < out.length; i += 2) {
      if (out[i] === key) {
        out[i + 1] = val;
        found = true;
        break;
      }
    }
    if (!found) {
      out.push(key, val);
    }
  }
  return out;
}

export function assertAttributeName(name: string): string {
  if (name.length === 0 || INVALID_ATTRIBUTE_NAME.test(name)) {
    throw new DOMException(`Invalid attribute name: ${JSON.stringify(name)}`, 'InvalidCharacterError');
  }
  return name;
}

export function validAttributeName(name: string): boolean {
  return name.length !== 0 && !INVALID_ATTRIBUTE_NAME.test(name);
}

/**
 * How many listeners have been added, in this process. A listener does nothing on a server, but one
 * existing means the page needs a browser program, which the compiler asks when it builds a page.
 */
let eventListeners = 0;

export function noteEventListener(): void {
  eventListeners++;
}

export function noteEventListeners(): number {
  return eventListeners;
}

type Style = Record<string, string> & { cssText?: string };

/**
 * A node of a server render: a view, an element record, or a node a region shows (a prepared
 * region, a page's HTML, `view.ts`). It prints itself; its parent is the record it was appended
 * to, if any.
 */
export interface ServerNode {
  readonly nodeType: number;
  parentNode: ViewElement | null;
  readonly textContent: string | null;
  toString(markers: boolean, initialTexts?: boolean): string;
}

export class ViewElement implements ServerNode {
  readonly nodeType = 1;
  /** The record a program appended this one to (a form's hidden field), or none. */
  parentNode: ViewElement | null = null;

  className = '';
  innerHTML?: string;
  /**
   * Whether `textContent` replaced the children. The view then writes the record's text instead of
   * its template's children (`view.ts`), as a browser element's would be replaced.
   */
  childrenReplaced = false;

  private readonly info: TagInfo;
  private replacedText = '';
  /** What a program appended after the template's children, in order. */
  private appended: ServerNode[] | null = null;
  // Most elements carry few attributes; keep them in a flat `[k, v, ...]` pair array to avoid
  // allocating a `Map` per element during SSR. Materialized lazily only if `.attributes` is read.
  private ownPairs: string[] | null = null;
  private ownAttributes: Map<string, string> | null = null;
  private ownStyle: Style | null = null;
  /** A `<select>` value has no attribute; it selects a descendant option (`view.ts`). */
  private selectValue: string | undefined;
  private selectValues: ReadonlySet<string> | undefined;

  /** `info`: the tag's, when the caller already has it (`tagInfo`), as a written row's plan does. */
  constructor(
    readonly tagName: string,
    readonly namespaceURI: string = HTML_NAMESPACE,
    info?: TagInfo,
    initialPairs?: string[],
  ) {
    this.info = info ?? tagInfo(tagName, namespaceURI);
    if (initialPairs !== undefined && initialPairs.length > 0) this.ownPairs = initialPairs;
  }

  /** Normalized tag name and whether it is void. */
  get tag(): TagInfo {
    return this.info;
  }

  get attributes(): Map<string, string> {
    if (this.ownAttributes === null) {
      const map = new Map<string, string>();
      const pairs = this.ownPairs;
      if (pairs !== null) {
        for (let i = 0; i < pairs.length; i += 2) map.set(pairs[i]!, pairs[i + 1]!);
        this.ownPairs = null;
      }
      this.ownAttributes = map;
    }
    return this.ownAttributes;
  }

  get style(): Style {
    return this.ownStyle ??= {};
  }

  set style(value: Style) {
    this.ownStyle = value;
  }

  /** The record's own text: what replaced its children, with that of what was appended after. */
  get textContent(): string {
    return this.childrenReplaced ? this.replacedText : '';
  }

  set textContent(text: string) {
    this.dropAppended();
    this.childrenReplaced = true;
    this.replacedText = text;
  }

  get firstChild(): ServerNode | null {
    return this.appended?.[0] ?? null;
  }

  /** Whether the record holds children of its own: replaced text, or what was appended. */
  get hasChildren(): boolean {
    return (this.childrenReplaced && this.replacedText !== '') || (this.appended !== null && this.appended.length > 0);
  }

  appendChild<T extends ServerNode>(child: T): T {
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    (this.appended ??= []).push(child);
    child.parentNode = this;
    return child;
  }

  removeChild<T extends ServerNode>(child: T): T {
    const index = this.appended?.indexOf(child) ?? -1;
    if (index !== -1) {
      this.appended!.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  private dropAppended(): void {
    if (this.appended === null) return;
    for (const child of this.appended) child.parentNode = null;
    this.appended = null;
  }

  /** Clear mutable fields so a printed row's record can be reused safely across rows. */
  reset(): void {
    this.className = '';
    this.innerHTML = undefined;
    this.childrenReplaced = false;
    this.replacedText = '';
    this.appended = null;
    this.ownStyle = null;
    this.selectValue = undefined;
    this.selectValues = undefined;
    if (this.ownPairs !== null) this.ownPairs.length = 0;
    if (this.ownAttributes !== null && this.ownAttributes.size > 0) {
      this.ownAttributes.clear();
    }
  }

  /** The HTML of the record's own children: replaced text, then what was appended. */
  childrenHtml(markers: boolean, initialTexts: boolean): string {
    let out = this.childrenReplaced ? escapeHtml(this.replacedText) : '';
    if (this.appended !== null) for (const child of this.appended) out += child.toString(markers, initialTexts);
    return out;
  }

  setAttribute(name: string, value: string): void {
    // HTML attribute names are case-insensitive; foreign (SVG/MathML) names
    // such as `viewBox` are not.
    const key = this.isHtml ? normalizeHtmlAttributeName(name) : validateForeignAttributeName(name);
    const str = String(value);
    if (this.ownAttributes !== null) {
      this.ownAttributes.set(key, str);
      return;
    }
    const pairs = this.ownPairs;
    if (pairs === null) {
      this.ownPairs = [key, str];
      return;
    }
    for (let i = 0; i < pairs.length; i += 2) {
      if (pairs[i] === key) {
        pairs[i + 1] = str;
        return;
      }
    }
    pairs.push(key, str);
  }

  private get isHtml(): boolean {
    return this.namespaceURI === HTML_NAMESPACE;
  }

  setAttributeNS(_namespace: string | null, qualifiedName: string, value: string): void {
    this.setAttribute(qualifiedName, value);
  }

  getAttribute(name: string): string | null {
    if (!validAttributeName(name)) return null;
    const key = this.isHtml ? name.toLowerCase() : name;
    if (this.ownAttributes !== null) return this.ownAttributes.get(key) ?? null;
    const pairs = this.ownPairs;
    if (pairs === null) return null;
    for (let i = 0; i < pairs.length; i += 2) {
      if (pairs[i] === key) return pairs[i + 1]!;
    }
    return null;
  }

  removeAttribute(name: string): void {
    if (!validAttributeName(name)) return;
    const key = this.isHtml ? name.toLowerCase() : name;
    if (this.ownAttributes !== null) {
      this.ownAttributes.delete(key);
      return;
    }
    const pairs = this.ownPairs;
    if (pairs === null) return;
    for (let i = 0; i < pairs.length; i += 2) {
      if (pairs[i] === key) {
        pairs.splice(i, 2);
        return;
      }
    }
  }

  hasAttribute(name: string): boolean {
    if (!validAttributeName(name)) return false;
    const key = this.isHtml ? name.toLowerCase() : name;
    if (this.ownAttributes !== null) return this.ownAttributes.has(key);
    const pairs = this.ownPairs;
    if (pairs === null) return false;
    for (let i = 0; i < pairs.length; i += 2) {
      if (pairs[i] === key) return true;
    }
    return false;
  }

  /**
   * Compiled JSX lowers form state (`value`, `checked`, `disabled`, ...) to property writes. A
   * record has no live state to hold them, so they are reflected into the attributes it writes.
   */
  get value(): string {
    const tag = this.info.tag;
    if (tag === 'textarea') return this.textContent;
    if (tag === 'select') return this.selectValue ?? '';
    return this.getAttribute('value') ?? '';
  }

  set value(value: unknown) {
    const tag = this.info.tag;
    if (tag === 'select') {
      if (Array.isArray(value)) {
        this.selectValues = new Set(value.map((entry) => (entry == null ? '' : String(entry))));
        this.selectValue = undefined;
      } else {
        this.selectValues = undefined;
        this.selectValue = value == null ? '' : String(value);
      }
      return;
    }
    const text = value == null ? '' : String(value);
    if (tag === 'textarea') this.textContent = text;
    else this.setAttribute('value', text);
  }

  /** The value(s) a `<select>` was given, which select matching options (`view.ts`). */
  get selectedValue(): string | ReadonlySet<string> | undefined {
    return this.selectValues ?? this.selectValue;
  }

  get tabIndex(): number {
    return Number(this.getAttribute('tabindex') ?? -1);
  }

  set tabIndex(value: unknown) {
    this.setAttribute('tabindex', String(value));
  }

  addEventListener(type?: string): void {
    noteEventListener();
    if (type === 'submit') noteSubmitListener(this);
  }

  removeEventListener(): void {}

  /**
   * The start tag. `selected` is what a `<select>` above decided for an option: its own
   * `selected` attribute then gives way to it. A view writes it around the children its template
   * gives (`view.ts`).
   */
  openTag(markers: boolean, selected?: boolean): string {
    const tag = this.info.tag;
    const className = this.className;
    const cssText = this.ownStyle?.cssText;
    const pairs = this.ownPairs;
    const map = this.ownAttributes;
    // Nothing to write but the tag: a form is left to the rest, which may guard its submit.
    if (
      className === '' && !cssText &&
      (pairs === null || pairs.length === 0) &&
      (map === null || map.size === 0) &&
      selected !== true && tag !== 'form'
    ) return this.info.open;
    let out = '<' + tag;

    if (className !== '') {
      out += ' class="' + escapeAttribute(className) + '"';
    }
    if (cssText) {
      out += ' style="' + escapeAttribute(cssText) + '"';
    }
    const guarded = markers && tag === 'form' && awaitsSubmitListener(this);
    if (pairs !== null) {
      for (let i = 0; i < pairs.length; i += 2) {
        const key = pairs[i]!;
        if (guarded && key === 'method') continue;
        if (key === 'class' && className !== '') continue;
        if (key === 'style' && cssText) continue;
        if (key === 'selected' && selected !== undefined) continue;
        const val = pairs[i + 1]!;
        out += val === '' ? ' ' + key : ' ' + key + '="' + escapeAttribute(val) + '"';
      }
    } else if (map !== null) {
      for (const [key, val] of map) {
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

  /** The whole element, for a record a program appended (a form's hidden field), which no template gives. */
  toString(markers: boolean, initialTexts = false): string {
    const tag = this.info.tag;
    let out = this.openTag(markers);
    if (this.info.isVoid && !this.hasChildren) return out;
    if (this.innerHTML !== undefined) out += this.innerHTML;
    else if (tag === 'script' || tag === 'style') out += rawText(tag, this.textContent);
    else out += this.childrenHtml(markers, initialTexts);
    return out + '</' + tag + '>';
  }
}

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
  Object.defineProperty(ViewElement.prototype, property, {
    configurable: true,
    get(this: ViewElement) {
      return this.hasAttribute(attribute);
    },
    set(this: ViewElement, value: unknown) {
      if (value) this.setAttribute(attribute, '');
      else this.removeAttribute(attribute);
    },
  });
}

/**
 * view.ts — a compiled template's record on the server (`wiki5/design.md`).
 *
 * A server program clones a view where the browser's program clones a template
 * (`runtime/src/view.ts`). The view holds only what can change: one hole per node of the template,
 * in document order. A text site's hole holds its text, an element with dynamic sites holds a record
 * that the browser's own setters write (`element-record.ts`), and a hole the runtime's region code
 * needs as a node holds a container with that node as its anchor. Every other node is a constant
 * string, written once per namespace when the template is first used.
 *
 * Writing a view prints what a browser's clone of the template holds: the same start tags, the same
 * text escaping and empty-text addresses, and the same creation numbers (`runtime/src/adoption.ts`),
 * so a browser adopts it unchanged.
 */
import type { PreparedRange, ServerView, TemplateNode, ViewDocument, ViewTemplate } from '@auwla/runtime';
import type { Creations } from '@auwla/runtime/server';
import { getActiveEnvironment, ViewCond, ViewFused, ViewRegion, ViewRows } from '@auwla/runtime';
import { escapeHtml, rawText, ViewElement, type TagInfo } from './element-record';
import {
  numbered,
  StringComment,
  StringContainer,
  StringDocument,
  StringElement,
  StringText,
  stringNodeFactory,
  writingCreations,
  type StringRenderableNode,
} from './string-document';
import type { StreamNode } from './stream-regions';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

// ---------------------------------------------------------------------------------------------
// Compiling a template
// ---------------------------------------------------------------------------------------------

const ROOT = 0;
const TEXT = 1;
const COMMENT = 2;
const OPEN = 3;
const CLOSE = 4;

/** The number in front of root `r` is `<!--[id-->`, or `<!--[id.r-->` for one of several roots. */
type RootSuffix = string | null;

interface RootOp { readonly op: typeof ROOT; readonly suffix: string }
interface TextOp { readonly op: typeof TEXT; readonly k: number; readonly suffix: RootSuffix }
interface CommentOp { readonly op: typeof COMMENT; readonly k: number; readonly suffix: RootSuffix }
interface OpenOp {
  readonly op: typeof OPEN;
  readonly k: number;
  readonly info: TagInfo;
  /** The start tag when the element has no record, or a select above decides nothing. */
  readonly open: string;
  /** The template's `value` attribute, for an option a select above chooses by value. */
  readonly value: string | null;
  /** The template's attributes, to write an option's start tag with a select's decision. */
  readonly statics: readonly string[];
  /** Its own index among the segments, and its matching `CLOSE`'s. */
  readonly at: number;
  close: number;
}
interface CloseOp {
  readonly op: typeof CLOSE;
  readonly k: number;
  readonly info: TagInfo;
  /** Whether the template gives the element children (a void one without them has no end tag). */
  readonly children: boolean;
}

type Segment = string | RootOp | TextOp | CommentOp | OpenOp | CloseOp;

/** What `a(k)` and `e(k)` need to know about a hole. */
interface Hole {
  readonly kind: typeof TEXT | typeof COMMENT | typeof OPEN;
  /** An element's tag as written, and the namespace it is created in. */
  readonly tag: string;
  readonly namespace: string;
  readonly statics: readonly string[];
  /** For a text or comment: the element it sits in, which region code reads for its namespace. */
  readonly parentNamespace: string;
  readonly parentTag: string;
  readonly suffix: RootSuffix;
}

/** A root's extent: its segments `[from, to)` and its holes `[k, end)`. */
interface RootExtent {
  readonly element: boolean;
  readonly suffix: string;
  readonly from: number;
  readonly to: number;
  readonly k: number;
  readonly end: number;
}

interface CompiledView {
  readonly segments: readonly Segment[];
  readonly holes: readonly Hole[];
  readonly roots: readonly RootExtent[];
}

const NO_STATICS: readonly string[] = Object.freeze([]);

/** Elements written through an `OPEN`/`CLOSE` pair even without a record. */
function needsOps(tag: string): boolean {
  return tag === 'option' || tag === 'select' || tag === 'script' || tag === 'style';
}

/**
 * An element with only its template's attributes: a record (`element-record.ts`) given them as the
 * template builder gives them (`runtime/src/markup.ts`), so its start tag is what a browser's clone
 * of the template holds, name case and duplicates included.
 */
function staticElement(tag: string, namespace: string, statics: readonly string[]): ViewElement {
  const element = new ViewElement(tag, namespace);
  for (let index = 0; index < statics.length; index += 2) element.setAttribute(statics[index]!, statics[index + 1]!);
  return element;
}

function compileView(template: ViewTemplate, namespace: 'html' | 'svg'): CompiledView {
  const records = new Set(template.records);
  const segments: Segment[] = [];
  const holes: Hole[] = [];
  const rootNamespace = namespace === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE;
  const several = template.roots.length > 1;

  const push = (segment: Segment): void => {
    // Adjacent constant text is one string.
    const last = segments.length - 1;
    if (typeof segment === 'string' && typeof segments[last] === 'string') segments[last] += segment;
    else segments.push(segment);
  };

  const visit = (node: TemplateNode, own: 'html' | 'svg', parentNamespace: string, parentTag: string, suffix: RootSuffix): void => {
    const k = holes.length;

    if (node === null || node === '') {
      const kind = node === null ? COMMENT : TEXT;
      holes.push({ kind, tag: '', namespace: '', statics: NO_STATICS, parentNamespace, parentTag, suffix });
      push({ op: kind, k, suffix });
      return;
    }

    if (typeof node === 'string') {
      // A constant text is a node too: it keeps its hole number, though nothing writes it.
      holes.push({ kind: TEXT, tag: '', namespace: '', statics: NO_STATICS, parentNamespace, parentTag, suffix });
      if (suffix !== null) push({ op: ROOT, suffix });
      push(escapeHtml(node));
      return;
    }

    const tag = node[0];
    const elementSpace = tag === 'svg' ? 'svg' : own;
    const elementNamespace = elementSpace === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE;
    const statics = node[1] === 0 ? NO_STATICS : node[1];
    holes.push({ kind: OPEN, tag, namespace: elementNamespace, statics, parentNamespace, parentTag, suffix });
    if (suffix !== null) push({ op: ROOT, suffix });

    const element = staticElement(tag, elementNamespace, statics);
    const info = element.tag;
    const inner = tag === 'foreignObject' ? 'html' : elementSpace;
    const childCount = node.length - 2;
    const viaOps = records.has(k) || needsOps(info.tag);

    let open: OpenOp | null = null;
    if (viaOps) {
      open = { op: OPEN, k, info, open: element.openTag(false), value: element.getAttribute('value'), statics, at: segments.length, close: -1 };
      push(open);
    } else {
      push(element.openTag(false));
    }

    for (let index = 2; index < node.length; index++) {
      visit(node[index] as TemplateNode, inner, elementNamespace, tag, null);
    }

    if (open !== null) {
      open.close = segments.length;
      push({ op: CLOSE, k, info, children: childCount > 0 });
    } else if (!(info.isVoid && childCount === 0)) {
      push(`</${info.tag}>`);
    }
  };

  const roots: RootExtent[] = [];
  template.roots.forEach((root, index) => {
    const from = segments.length;
    const k = holes.length;
    const suffix = several ? `.${index}` : '';
    visit(root, namespace, rootNamespace, '', suffix);
    // Every root starts with an op (its `ROOT`, or its hole's), so no constant text merges across
    // two roots and each root's segments are its own.
    roots.push({ element: Array.isArray(root), suffix, from, to: segments.length, k, end: holes.length });
  });
  return { segments, holes, roots };
}

function compiled(template: ViewTemplate, namespace: 'html' | 'svg'): CompiledView {
  if (namespace === 'svg') return (template.svg ??= compileView(template, 'svg')) as CompiledView;
  return (template.html ??= compileView(template, 'html')) as CompiledView;
}

// ---------------------------------------------------------------------------------------------
// Anchors for region code
// ---------------------------------------------------------------------------------------------

/**
 * A hole the runtime's region code took as a node: its anchor (the text or comment that was the
 * template's placeholder) and what region code inserts before it. Region code reads the element
 * around it for its namespace (`renderNamespace`), so it reports that element's.
 */
export class HoleContainer extends StringContainer implements StringRenderableNode {
  readonly nodeType = 1;

  constructor(
    readonly namespaceURI: string,
    readonly localName: string,
    readonly anchor: StringRenderableNode,
  ) {
    super();
    this.appendChild(anchor);
  }

  get tagName(): string {
    return this.localName;
  }

  get textContent(): string {
    let text = '';
    for (let child = this.firstChild; child !== null; child = child.nextSibling) text += child.textContent ?? '';
    return text;
  }

  cloneNode(): StringRenderableNode {
    throw new Error('auwla: a view hole is not cloned');
  }

  override toString(markers: boolean, initialTexts = false): string {
    let out = '';
    for (let child = this.firstChild; child !== null; child = child.nextSibling) {
      out += child.toString(markers, initialTexts);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------------------------

/**
 * What a region prints before its end text (`runtime/src/view-region.ts`): what a browser's slot
 * holds between its anchors. Its opening comment, written with markers, then what a stored JSX value
 * or a page shows, or each row with its own end text.
 */
function regionContent(region: ViewRegion, markers: boolean, initial: boolean): string {
  let out = markers && region.label !== null ? LABELS[region.label] ?? `<!--${region.label}-->` : '';
  const nodes = region.nodes;
  if (nodes !== null) {
    for (const node of nodes) out += (node as unknown as StringRenderableNode).toString(markers, initial);
  }
  const rows = region.rows;
  if (rows !== null) {
    for (const row of rows) out += regionContent(row, markers, initial) + endText(row.text, initial);
  }
  return out;
}

/** A region's opening comments, written once rather than for each row. */
const LABELS: Readonly<Record<string, string>> = {
  'aw:value': '<!--aw:value-->',
  'aw:list': '<!--aw:list-->',
  'aw:page': '<!--aw:page-->',
};

/** A region's end text, as its anchor printed: an empty one marks itself among initial bindings. */
function endText(text: string, initial: boolean): string {
  // Every row's is empty.
  if (text === '') return initial ? '<!--aw:empty-->' : '';
  return escapeHtml(text);
}

/**
 * What a conditional prints (`runtime/src/view-cond.ts`): its comments, written with markers, and
 * the branch it shows between them; nothing once disposed, as the browser's removes its comments.
 */
function condHtml(cond: ViewCond, markers: boolean, initial: boolean, numbered: boolean): string {
  if (cond.removed) return '';
  return rangeHtml(cond.label, cond.openId, cond.closeId, cond.nodes, markers, initial, numbered);
}

/**
 * Nodes between an opening comment with data `label` and a closing `/aw`, as a browser's range
 * holds them: a conditional's (`condHtml`) or a prepared region's (`ViewPrepared`). Each comment
 * carries the number it took as a creation when the render is numbered.
 */
function rangeHtml(
  label: string,
  openId: string | undefined,
  closeId: string | undefined,
  nodes: readonly Node[] | null,
  markers: boolean,
  initial: boolean,
  numbered: boolean,
): string {
  // As a comment node prints its data, none that could end the comment early.
  const open = markers && !label.includes('-->') && !label.endsWith('-') ? `<!--${label}-->` : '';
  let out = numbered ? mark(openId, open) : open;
  if (nodes !== null) {
    for (const node of nodes) out += (node as unknown as StringRenderableNode).toString(markers, initial);
  }
  const close = markers ? '<!--/aw-->' : '';
  return out + (numbered ? mark(closeId, close) : close);
}

/**
 * A server's prepared region (`runtime/src/prepared-region.ts`, `Group` and `suspend`): the range
 * its decisions write, as a record. A browser's range keeps the nodes it shows between two comments
 * and stages a draft in a fragment off the page; this keeps both lists and prints the shown one
 * between the same comments, numbered as the browser's creations are (`viewPrepared`). It is a
 * region's node, so it prints where the region puts it, and streaming walks what it shows.
 */
export class ViewPrepared implements StringRenderableNode, StreamNode {
  readonly nodeType = 1;
  parentNode: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  readonly firstChild = null;
  readonly lastChild = null;

  /** What the range shows. */
  private shown: Node[] = [];
  /** The draft staged off the page. */
  private staged: Node[] = [];
  /** Taken away, its comments with it: it prints nothing. */
  private removed = false;

  constructor(
    private readonly label: string,
    private readonly openId: string | undefined,
    private readonly closeId: string | undefined,
  ) {}

  /** Its operations, in the order the region takes them apart (`PreparedRange`). */
  range(): PreparedRange {
    return [
      () => this.nodes(),
      (nodes) => this.show(nodes),
      () => this.clear(),
      () => this.remove(),
      () => this.stage(),
      (nodes) => this.hold(nodes),
      () => this.publish(),
      () => this.withdraw(),
      () => this.release(),
    ];
  }

  nodes(): Node[] {
    return [this as unknown as Node];
  }

  show(nodes: readonly Node[]): void {
    this.shown.push(...nodes);
  }

  clear(): void {
    this.shown = [];
  }

  remove(): void {
    this.shown = [];
    this.removed = true;
  }

  /** The browser's draft fragment is a creation: it takes its number, and prints nothing. */
  stage(): void {
    getActiveEnvironment().creations?.next();
    this.staged = [];
  }

  hold(nodes: readonly Node[]): void {
    this.staged.push(...nodes);
  }

  publish(): void {
    this.shown = this.staged;
    this.staged = [];
  }

  withdraw(): void {
    this.staged.push(...this.shown);
    this.shown = [];
  }

  release(): void {
    this.staged = [];
  }

  get textContent(): string {
    let text = '';
    for (const node of this.shown) text += node.textContent ?? '';
    return text;
  }

  /** The elements it shows, as a view's `elements` reads a region's (`<head>`). */
  elements(into: Element[]): void {
    for (const node of this.shown) elementsOf(node as unknown as StringRenderableNode, into);
  }

  streamParts(): StreamNode[] {
    return this.shown as unknown as StreamNode[];
  }

  toString(markers: boolean, initialTexts = false): string {
    if (this.removed) return '';
    return rangeHtml(this.label, this.openId, this.closeId, this.shown, markers, initialTexts, writingCreations());
  }

  appendChild(child: StringRenderableNode): StringRenderableNode { return child; }
  insertBefore(node: StringRenderableNode): StringRenderableNode { return node; }
  removeChild(child: StringRenderableNode): StringRenderableNode { return child; }

  cloneNode(): StringRenderableNode {
    throw new Error('auwla: a prepared region is not cloned');
  }
}

/** The elements `node` puts at its level: itself, or what a view or a prepared region shows there. */
function elementsOf(node: StringRenderableNode, into: Element[]): void {
  if (node instanceof ViewNode) into.push(...node.elements());
  else if (node instanceof ViewPrepared) node.elements(into);
  else if (node instanceof StringElement || node instanceof ViewElement) into.push(node as unknown as Element);
}

/** A creation's number in front of what it prints, as `numbered` writes a node's. */
function mark(id: string | undefined, html: string): string {
  if (id === undefined) return html;
  return html === '' ? `<!--[${id}/-->` : `<!--[${id}-->${html}`;
}

/** The text a region holds, as `textContent` reads the nodes a browser's slot would hold. */
function regionText(region: ViewRegion): string {
  let text = '';
  const nodes = region.nodes;
  if (nodes !== null) for (const node of nodes) text += node.textContent ?? '';
  const rows = region.rows;
  if (rows !== null) for (const row of rows) text += regionText(row);
  return text + region.text;
}

/** The nodes a region holds, in order, as streaming walks them (`stream-regions.ts`). */
function regionParts(region: ViewRegion, into: StreamNode[]): StreamNode[] {
  const nodes = region.nodes;
  if (nodes !== null) for (const node of nodes) into.push(node as unknown as StreamNode);
  const rows = region.rows;
  if (rows !== null) for (const row of rows) regionParts(row, into);
  return into;
}

// ---------------------------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------------------------

/** The value a `<select>` above was given, while its options are written. */
let selecting: { readonly value: string; matched: boolean } | null = null;

const TAGS = /<[^>]*>/g;
const ENTITIES = /&(amp|lt|gt|quot);/g;
const ENTITY_TEXT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };

/** The text of written HTML: what `textContent` reads from the nodes it would make. */
function textOfHtml(html: string): string {
  return html.replace(TAGS, '').replace(ENTITIES, (_entity, name: string) => ENTITY_TEXT[name]!);
}

export class ViewNode implements StringRenderableNode, ServerView {
  readonly nodeType = 1;
  parentNode: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  readonly firstChild = null;
  readonly lastChild = null;

  readonly v: unknown[];
  s: ServerView['s'] = null;
  private readonly view: CompiledView;

  constructor(
    template: ViewTemplate,
    namespace: 'html' | 'svg',
    /** This clone's creation number, when the render writes numbers. */
    private readonly id: string | undefined,
    /** The numbering it was cloned under (`ServerView.c`). */
    readonly c: Creations | undefined,
  ) {
    this.view = compiled(template, namespace);
    this.v = new Array(this.view.holes.length);
  }

  a(k: number): Node {
    const content = this.v[k];
    if (content instanceof HoleContainer) return content.anchor as unknown as Node;

    const hole = this.view.holes[k]!;
    const anchor: StringRenderableNode = hole.kind === TEXT
      ? new StringText(typeof content === 'string' ? content : '')
      : new StringComment('');
    this.v[k] = new HoleContainer(hole.parentNamespace, hole.parentTag, anchor);
    // A root's number is its anchor's, written where the anchor ends up: after what a region puts
    // before it, as the browser's own text or comment root is numbered.
    if (hole.suffix !== null && this.id !== undefined) this.c?.note?.(anchor as unknown as Node, this.id + hole.suffix);
    return anchor as unknown as Node;
  }

  t(k: number, text: string): void {
    const content = this.v[k];
    // Once region code made the anchor, the anchor is what gets written; a region's end text is.
    if (content instanceof HoleContainer) (content.anchor as StringText).data = text;
    else if (content instanceof ViewRegion) content.text = text;
    else this.v[k] = text;
  }

  n(k: number, inherited?: 'html' | 'svg'): 'html' | 'svg' {
    const hole = this.view.holes[k]!;
    // A root's parent in the browser is a fragment, which takes the namespace it inherits.
    if (hole.suffix !== null) return inherited ?? 'html';
    return hole.parentNamespace === SVG_NAMESPACE && hole.parentTag !== 'foreignObject' ? 'svg' : 'html';
  }

  e(k: number): Element {
    let record = this.v[k];
    if (record === undefined) {
      const hole = this.view.holes[k]!;
      record = staticElement(hole.tag, hole.namespace, hole.statics);
      this.v[k] = record;
    }
    return record as Element;
  }

  get textContent(): string {
    return this.textOf(0, this.view.segments.length);
  }

  get ownerDocument(): unknown {
    return stringNodeFactory();
  }

  appendChild(child: StringRenderableNode): StringRenderableNode { return child; }
  insertBefore(node: StringRenderableNode): StringRenderableNode { return node; }
  removeChild(child: StringRenderableNode): StringRenderableNode { return child; }
  remove(): void { this.parentNode?.removeChild(this); }

  cloneNode(): StringRenderableNode {
    throw new Error('auwla: a view is not cloned');
  }

  /**
   * Numbers are written only while the session writes them (`writeCreations`), as each node's
   * were: a single root as `<!--[id-->`, several as `<!--[id.0-->`, `<!--[id.1-->`.
   */
  toString(markers: boolean, initialTexts = false): string {
    const id = writingCreations() ? this.id : undefined;
    return this.write(markers, initialTexts, id, 0, this.view.segments.length);
  }

  /**
   * What streaming walks as this view's children (`stream-regions.ts`), in document order: each
   * root element as a part numbered as the browser's clone of it is, and what a root text or
   * region's hole holds. A view has no child nodes, so this is how a region inside it is found.
   */
  streamParts(): StreamNode[] {
    const parts: StreamNode[] = [];
    for (const root of this.view.roots) {
      if (root.element && this.id !== undefined) parts.push(new ViewPart(this, root, this.id + root.suffix));
      else this.holeContents(root.k, root.end, parts);
    }
    return parts;
  }

  /** The nodes holes `[from, to)` hold: what region code put in an anchor's place or a record. */
  holeContents(from: number, to: number, into: StreamNode[]): StreamNode[] {
    for (let k = from; k < to; k++) {
      const content = this.v[k];
      if (content instanceof ViewRegion) {
        regionParts(content, into);
        continue;
      }
      if (content instanceof ViewFused) {
        for (const region of content.regions) regionParts(region, into);
        continue;
      }
      if (content instanceof ViewRows) {
        for (const row of content.list.committed()) into.push(row.entry.node as unknown as StreamNode);
        continue;
      }
      if (content instanceof ViewCond) {
        for (const node of content.nodes ?? []) into.push(node as unknown as StreamNode);
        continue;
      }
      if (!(content instanceof StringContainer)) continue;
      for (let child = content.firstChild; child !== null; child = child.nextSibling) into.push(child);
    }
    return into;
  }

  /**
   * The elements at this view's top level, as a browser's clone has them: each root element, and
   * the elements a region at a root holds. `<head>` in a component reads its tags this way
   * (`runtime/src/head.ts`).
   */
  elements(): Element[] {
    const elements: Element[] = [];
    for (const root of this.view.roots) {
      if (root.element) {
        elements.push(this.rootTag(root) as unknown as Element);
        continue;
      }
      for (const node of this.holeContents(root.k, root.end, [])) elementsOf(node as StringRenderableNode, elements);
    }
    return elements;
  }

  /** A root element's name, attributes and text: its record's, or its template's. */
  private rootTag(root: RootExtent): ViewTag {
    const hole = this.view.holes[root.k]!;
    const element = this.record(root.k) ?? staticElement(hole.tag, hole.namespace, hole.statics);
    return new ViewTag(element, this.textOf(root.from, root.to));
  }

  /** The HTML of segments `[from, to)`, numbered as the whole view's is. */
  writeExtent(markers: boolean, initial: boolean, from: number, to: number): string {
    return this.write(markers, initial, writingCreations() ? this.id : undefined, from, to);
  }

  /** Set by `open` when it wrote the element's children too, so the loop goes on at its `CLOSE`. */
  private wroteChildren = false;

  private write(markers: boolean, initial: boolean, id: string | undefined, from: number, to: number): string {
    const segments = this.view.segments;
    let out = '';
    for (let index = from; index < to; index++) {
      const segment = segments[index]!;
      if (typeof segment === 'string') {
        out += segment;
        continue;
      }
      switch (segment.op) {
        case ROOT:
          if (id !== undefined) out += `<!--[${id}${segment.suffix}-->`;
          break;
        case TEXT: {
          // Most holes hold a site's text: written here, without the checks for what else a hole
          // can hold.
          const content = this.v[segment.k];
          if (typeof content === 'string' && segment.suffix === null) out += endText(content, initial);
          else out += this.text(segment, markers, initial, id);
          break;
        }
        case COMMENT:
          out += this.comment(segment, markers, initial, id);
          break;
        case OPEN:
          out += this.open(segment, markers, initial, id);
          // An element whose record replaced its children, a raw text element, or a select choosing
          // its option was written with its children.
          if (this.wroteChildren) {
            this.wroteChildren = false;
            index = segment.close - 1;
          }
          break;
        case CLOSE:
          out += this.close(segment, markers, initial);
          break;
      }
    }
    return out;
  }

  private text(segment: TextOp, markers: boolean, initial: boolean, id: string | undefined): string {
    const content = this.v[segment.k];
    if (content instanceof HoleContainer) return content.toString(markers, initial);
    let before = '';
    let value: string;
    let after = '';
    if (content instanceof ViewFused) {
      // The first part ends at the site's own text; each further one at a text of its own.
      const regions = content.regions;
      before = regionContent(regions[0]!, markers, initial);
      value = regions[0]!.text;
      for (let index = 1; index < regions.length; index++) {
        const region = regions[index]!;
        after += regionContent(region, markers, initial) + endText(region.text, initial);
      }
    } else if (content instanceof ViewRows) {
      // A row list's rows go before its anchor, whose text nothing writes.
      for (const row of content.list.committed()) before += (row.entry.node as unknown as StringRenderableNode).toString(markers, initial);
      value = '';
    } else if (content instanceof ViewRegion) {
      // A region prints where its anchor was, and its end text as the anchor did.
      before = regionContent(content, markers, initial);
      value = content.text;
    } else {
      value = (content ?? '') as string;
    }
    if (segment.suffix !== null && id !== undefined) {
      // A root's number is its end text's, after what the region holds, as the browser numbers it.
      return before + (value === '' ? `<!--[${id}${segment.suffix}/-->` : `<!--[${id}${segment.suffix}-->` + escapeHtml(value)) + after;
    }
    return before + endText(value, initial) + after;
  }

  private comment(segment: CommentOp, markers: boolean, initial: boolean, id: string | undefined): string {
    const content = this.v[segment.k];
    if (content instanceof HoleContainer) return content.toString(markers, initial);
    // A conditional took the placeholder's place, as the browser's removes it.
    if (content instanceof ViewCond) return condHtml(content, markers, initial, id !== undefined);
    const html = markers ? '<!---->' : '';
    if (segment.suffix !== null && id !== undefined) {
      return html === '' ? `<!--[${id}${segment.suffix}/-->` : `<!--[${id}${segment.suffix}-->` + html;
    }
    return html;
  }

  private record(k: number): ViewElement | undefined {
    return this.v[k] as ViewElement | undefined;
  }

  private open(segment: OpenOp, markers: boolean, initial: boolean, id: string | undefined): string {
    const record = this.record(segment.k);
    const tag = segment.info.tag;
    const selected = tag === 'option' && selecting !== null ? this.chooseOption(segment, record) : undefined;

    let out: string;
    if (record !== undefined) out = record.openTag(markers, selected);
    else if (selected === undefined) out = segment.open;
    else out = staticElement(tag, HTML_NAMESPACE, segment.statics).openTag(markers, selected);

    const withChildren = (body: string): string => {
      this.wroteChildren = true;
      return out + body;
    };

    if (record?.innerHTML !== undefined) return withChildren(record.innerHTML);
    if (record?.childrenReplaced === true) return withChildren(record.childrenHtml(markers, initial));
    if (tag === 'script' || tag === 'style') {
      return withChildren(rawText(tag, this.textOf(segment.at + 1, segment.close)));
    }

    // A select given a value chooses its first matching option, wherever the options come from:
    // the template, a list, a region.
    const value = tag === 'select' ? record?.selectedValue : undefined;
    if (value !== undefined) {
      const saved = selecting;
      selecting = { value, matched: false };
      const body = this.write(markers, initial, id, segment.at + 1, segment.close);
      selecting = saved;
      return withChildren(body);
    }
    return out;
  }

  private close(segment: CloseOp, markers: boolean, initial: boolean): string {
    const record = this.record(segment.k);
    // What the program appended after the template's children (a form's hidden fields).
    const extra = record !== undefined && record.innerHTML === undefined && !record.childrenReplaced
      ? record.childrenHtml(markers, initial)
      : '';
    const children = segment.children || record?.hasChildren === true;
    if (segment.info.isVoid && !children) return extra;
    return extra + `</${segment.info.tag}>`;
  }

  /** As the string document chose: the first option whose value matches the select's. */
  private chooseOption(segment: OpenOp, record: ViewElement | undefined): boolean {
    const choice = selecting!;
    const value = (record !== undefined ? record.getAttribute('value') : segment.value)
      ?? this.textOf(segment.at + 1, segment.close).replace(/[\t\n\f\r ]+/g, ' ').trim();
    const selected = !choice.matched && value === choice.value;
    choice.matched ||= selected;
    return selected;
  }

  /** The text of segments `[from, to)`, as `textContent` reads the nodes they stand for. */
  private textOf(from: number, to: number): string {
    const segments = this.view.segments;
    let text = '';
    for (let index = from; index < to; index++) {
      const segment = segments[index]!;
      if (typeof segment === 'string') {
        text += textOfHtml(segment);
        continue;
      }
      if (segment.op === TEXT || segment.op === COMMENT) {
        const content = this.v[segment.k];
        if (content instanceof HoleContainer) text += content.textContent;
        else if (content instanceof ViewRegion) text += regionText(content);
        else if (content instanceof ViewFused) for (const region of content.regions) text += regionText(region);
        else if (content instanceof ViewRows) for (const row of content.list.committed()) text += row.entry.node.textContent ?? '';
        else if (content instanceof ViewCond) for (const node of content.nodes ?? []) text += node.textContent ?? '';
        else if (segment.op === TEXT) text += (content ?? '') as string;
      } else if (segment.op === OPEN) {
        const record = this.record(segment.k);
        if (record?.innerHTML !== undefined) {
          text += textOfHtml(record.innerHTML);
          index = segment.close;
        } else if (record?.childrenReplaced === true) {
          text += record.textContent;
          index = segment.close;
        }
      }
    }
    return text;
  }
}

/**
 * One root element of a view, read as an element: its start tag's name and attributes, and the
 * text it holds. What `ViewNode.elements` gives, for code that reads tags (`runtime/src/head.ts`).
 */
class ViewTag {
  readonly nodeType = 1;

  constructor(private readonly element: ViewElement, readonly textContent: string) {}

  get tagName(): string {
    return this.element.tagName;
  }

  get attributes(): Map<string, string> {
    return this.element.attributes;
  }

  getAttribute(name: string): string | null {
    return this.element.getAttribute(name);
  }

  hasAttribute(name: string): boolean {
    return this.element.hasAttribute(name);
  }
}

/**
 * One root element of a view, as streaming sees it (`ViewNode.streamParts`): a region the browser
 * can replace, numbered `<!--[id-->` or `<!--[id.r-->` as the browser's clone root is. Made when a
 * settlement is compared, never while rendering.
 */
class ViewPart implements StreamNode {
  readonly nodeType = 1;
  readonly firstChild = null;
  readonly nextSibling = null;

  constructor(private readonly view: ViewNode, private readonly root: RootExtent, readonly creation: string) {}

  streamParts(): StreamNode[] {
    return this.view.holeContents(this.root.k, this.root.end, []);
  }

  toString(markers: boolean, initialTexts = false): string {
    return this.view.writeExtent(markers, initialTexts, this.root.from, this.root.to);
  }
}

/**
 * HTML a server writes as given (`DocumentLike.htmlWriter`): a server page's, read again each
 * time the page is written so a later generation is what the document gets
 * (`runtime/src/content-region.ts`), and a page delivered as HTML (`session.ts`). A page's HTML is a
 * numbered creation, so a browser adopting it takes its element.
 */
class ViewHtml implements StringRenderableNode {
  readonly nodeType = 1;
  parentNode: StringRenderableNode | null = null;
  previousSibling: StringRenderableNode | null = null;
  nextSibling: StringRenderableNode | null = null;
  readonly firstChild = null;
  readonly lastChild = null;
  readonly textContent = null;

  constructor(private readonly write: () => string) {}

  toString(): string {
    return numbered(this, this.write());
  }

  appendChild(child: StringRenderableNode): StringRenderableNode { return child; }
  insertBefore(node: StringRenderableNode): StringRenderableNode { return node; }
  removeChild(child: StringRenderableNode): StringRenderableNode { return child; }

  cloneNode(): StringRenderableNode {
    const snapshot = this.write();
    return new ViewHtml(() => snapshot);
  }
}

const HTML_WRITER = Object.freeze({
  create: (write: () => string) => new ViewHtml(write) as unknown as Node,
});

/** How many `withBrowserPrograms` calls are running. */
let browserPrograms = 0;

/**
 * Renders made inside `run` may render a browser's build through the string document, which a
 * server otherwise refuses (`runtime/src/markup.ts`). For tests that compare a server build's views
 * with it (`compiler/tests/delivery/views.test.ts`) until the string document goes (`wiki5/plan.md`).
 */
export function withBrowserPrograms<T>(run: () => T): T {
  browserPrograms++;
  try {
    return run();
  } finally {
    browserPrograms--;
  }
}

/** A render's document: the string document's anchors, and views for the server program's templates. */
class ServerDocument extends StringDocument implements ViewDocument {
  readonly rendersBrowserPrograms = browserPrograms > 0;
  readonly htmlWriter = HTML_WRITER;

  cloneView(
    template: ViewTemplate,
    namespace: 'html' | 'svg',
    id: string | undefined,
    creations: Creations | undefined,
  ): ServerView {
    return new ViewNode(template, namespace, id, creations);
  }

  preparedRange(label: string, openId: string | undefined, closeId: string | undefined): PreparedRange {
    return new ViewPrepared(label, openId, closeId).range();
  }

  /**
   * An element a server program makes itself, which no template gives: a native form's hidden
   * fields (`runtime/src/server-form-action.ts`), appended to the form's record. A browser's program
   * rendered here for a test to compare with makes the string document's own.
   */
  override createElement(tagName: string): Element {
    return this.rendersBrowserPrograms ? super.createElement(tagName) : new ViewElement(tagName) as unknown as Element;
  }

  override createElementNS(namespaceURI: string, qualifiedName: string): Element {
    return this.rendersBrowserPrograms
      ? super.createElementNS(namespaceURI, qualifiedName)
      : new ViewElement(qualifiedName, namespaceURI) as unknown as Element;
  }
}

/** One string tier shared by result and stream rendering. */
export function stringTier() {
  return { mode: 'server-string' as const, document: new ServerDocument() };
}

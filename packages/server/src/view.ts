/**
 * view.ts — a compiled template's record on the server (`wiki/compiler/server-html.md`).
 *
 * A server program clones a view where the browser's program clones a template
 * (`runtime/src/view.ts`). The view holds only what can change: one hole per node of the template,
 * in document order. A text site's hole holds its text, an element with dynamic sites holds a record
 * that the browser's own setters write (`element-record.ts`), and a region's placeholder holds the
 * region's record (`runtime/src/view-region.ts`, `view-cond.ts`). Every other node is a constant
 * string, written once per namespace when the template is first used.
 *
 * Writing a view prints what a browser's clone of the template holds: the same start tags, the same
 * text escaping and empty-text addresses, and the same creation numbers (`runtime/src/adoption.ts`),
 * so a browser adopts it unchanged.
 */
import type { DocumentLike, FlatRenderList, PreparedRange, PrintedRowBuffer, ServerView, TemplateNode, ViewDocument, ViewTemplate } from '@auwla/runtime';
import { booleanText, classValue, textValue, type Creations } from '@auwla/runtime/server';
import { getActiveEnvironment, ViewCond, ViewFused, ViewLeaf, ViewRegion, ViewRows } from '@auwla/runtime';
import { assertAttributeName, escapeAttribute, escapeHtml, rawText, tagInfo, ViewElement, type ServerNode, type TagInfo } from './element-record';
import { numbered, writingCreations } from './creation-numbers';
import type { StreamNode } from './stream-regions';

/** A stored JSX value's program, values and key, as a region keeps a printed row. */
type CapturedRender = NonNullable<ViewRegion['printed']>;
type PrintedProgram = NonNullable<CapturedRender['program']['print']>;

export type { ServerNode };

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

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
  /** Not an option, a select, or a raw text element: a record changes only its start tag. */
  readonly plain: boolean;
}
interface CloseOp {
  readonly op: typeof CLOSE;
  readonly k: number;
  readonly info: TagInfo;
  /** Whether the template gives the element children (a void one without them has no end tag). */
  readonly children: boolean;
  /** Its end tag when its record appended nothing: none for a void element without children. */
  readonly end: string;
}

type Segment = string | RootOp | TextOp | CommentOp | OpenOp | CloseOp;

const NO_INFO: TagInfo = Object.freeze({ tag: '', isVoid: false, open: '' });

/** Every field any op has, in one order (`shaped`). */
const OP_FIELDS = {
  op: ROOT, k: -1, suffix: null, info: NO_INFO, open: '', value: null, statics: [] as readonly string[],
  at: -1, close: -1, plain: false, children: false, end: '',
};

/**
 * An op with every field of every op, in one order, so the writer's reads of `op` and `k` meet one
 * shape: ops of four shapes made those reads a large part of printing a row.
 */
function shaped<T extends Exclude<Segment, string>>(fields: T): T {
  return { ...OP_FIELDS, ...fields };
}

/** What `e(k)` and `n(k)` need to know about a hole. */
interface Hole {
  /** An element's tag as written, and the namespace it is created in. */
  readonly tag: string;
  readonly namespace: string;
  readonly statics: readonly string[];
  /** For a text or comment: the element it sits in, whose namespace its content takes (`n(k)`). */
  readonly parentNamespace: string;
  readonly parentTag: string;
  readonly suffix: RootSuffix;
}

/** A root's extent: its segments `[from, to)` and its holes `[k, end)`. */
interface RootExtent {
  readonly element: boolean;
  /** What follows the view's number in the root's marker: `.i` of several roots, `^` (`madeWrapperMark`). */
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
export function staticElement(tag: string, namespace: string, statics: readonly string[]): ViewElement {
  const element = new ViewElement(tag, namespace);
  for (let index = 0; index < statics.length; index += 2) element.setAttribute(statics[index]!, statics[index + 1]!);
  return element;
}

/**
 * `^` after the number of a `<tbody>` or `<colgroup>` the program made. A row or column the program
 * puts straight in a `<table>` parses inside one the parser adds, so `<!--[N--><tbody><tr>` and
 * `<!--[N--><tr>` give the same tree. The browser reads an unmarked number before such a wrapper as
 * the row's (`runtime/src/adoption.ts`, `collectCreations`); a made wrapper is the rarer case, so
 * it carries the mark.
 */
export function madeWrapperMark(tag: string): string {
  return tag === 'tbody' || tag === 'colgroup' ? '^' : '';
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
      holes.push({ tag: '', namespace: '', statics: NO_STATICS, parentNamespace, parentTag, suffix });
      push(node === null ? shaped<CommentOp>({ op: COMMENT, k, suffix }) : shaped<TextOp>({ op: TEXT, k, suffix }));
      return;
    }

    if (typeof node === 'string') {
      // A constant text is a node too: it keeps its hole number, though nothing writes it.
      holes.push({ tag: '', namespace: '', statics: NO_STATICS, parentNamespace, parentTag, suffix });
      if (suffix !== null) push(shaped<RootOp>({ op: ROOT, suffix }));
      push(escapeHtml(node));
      return;
    }

    const tag = node[0];
    const elementSpace = tag === 'svg' ? 'svg' : own;
    const elementNamespace = elementSpace === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE;
    const statics = node[1] === 0 ? NO_STATICS : node[1];
    holes.push({ tag, namespace: elementNamespace, statics, parentNamespace, parentTag, suffix });
    if (suffix !== null) push(shaped<RootOp>({ op: ROOT, suffix: suffix + madeWrapperMark(tag) }));

    const element = staticElement(tag, elementNamespace, statics);
    const info = element.tag;
    const inner = tag === 'foreignObject' ? 'html' : elementSpace;
    const childCount = node.length - 2;
    const viaOps = records.has(k) || needsOps(info.tag);

    let open: OpenOp | null = null;
    if (viaOps) {
      open = shaped<OpenOp>({
        op: OPEN, k, info, open: flat(element.openTag(false)), value: element.getAttribute('value'), statics,
        at: segments.length, close: -1, plain: !needsOps(info.tag),
      });
      push(open);
    } else {
      push(element.openTag(false));
    }

    for (let index = 2; index < node.length; index++) {
      visit(node[index] as TemplateNode, inner, elementNamespace, tag, null);
    }

    if (open !== null) {
      open.close = segments.length;
      push(shaped<CloseOp>({ op: CLOSE, k, info, children: childCount > 0, end: info.isVoid && childCount === 0 ? '' : flat(`</${info.tag}>`) }));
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
    const element = Array.isArray(root);
    // The creation a stream sends a region under is the number its marker prints, mark and all.
    const creation = element ? suffix + madeWrapperMark(root[0]) : suffix;
    roots.push({ element, suffix: creation, from, to: segments.length, k, end: holes.length });
  });
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    if (typeof segment === 'string') segments[index] = flat(segment);
  }
  return { segments, holes, roots };
}

/**
 * `text` as one string, not a rope. Constant HTML is joined from its parts with `+`, which leaves
 * the parts linked; each row that puts it in the page links them again, and encoding the page then
 * walks them once per row: 0.2 ms of the 1,000-row table's encoding, where the whole page flat
 * encodes in 0.07 ms (`bench/ssr`, 2026-12-13). Read back from JSON, it is a new string in one
 * piece. The value is the same either way; this only changes how the engine holds it.
 */
export function flat(text: string): string {
  return text.length < 13 ? text : JSON.parse(JSON.stringify(text)) as string;
}

function compiled(template: ViewTemplate, namespace: 'html' | 'svg'): CompiledView {
  if (namespace === 'svg') return (template.svg ??= compileView(template, 'svg')) as CompiledView;
  return (template.html ??= compileView(template, 'html')) as CompiledView;
}

// ---------------------------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------------------------

/**
 * What a region prints before its end text (`runtime/src/view-region.ts`): what a browser's slot
 * holds between its anchors. Its opening comment, written with markers, then what a stored JSX value
 * or a page shows, or each row with its own end text.
 */
export function regionContent(region: ViewRegion, markers: boolean, initial: boolean): string {
  let out = markers && region.label !== null ? LABELS[region.label] ?? `<!--${region.label}-->` : '';
  const nodes = region.nodes;
  if (nodes !== null) {
    for (const node of nodes) out += (node as unknown as ServerNode).toString(markers, initial);
  }
  if (region.printed !== null) {
    out += rowHtml(region.printed, writingCreations() ? region.printedId : undefined, region.namespace, markers, initial);
  }
  const rows = region.rows;
  if (rows !== null) {
    for (const row of rows) out += regionContent(row, markers, initial) + endText(row.text, initial);
  }
  const printedRows = region.printedRows;
  if (printedRows !== null) out += printedRowsHtml(region, printedRows, markers, initial);
  const flatRows = region.flatRows;
  if (flatRows !== null) out += flatRowsHtml(region, flatRows, markers, initial);
  return out;
}

/**
 * A flat-buffered printable list (`ViewRegion.flatRows`): looks up the print plan once and
 * writes every row directly from the single flat buffer at stride offsets.
 */
function flatRowsHtml(region: ViewRegion, rows: FlatRenderList, markers: boolean, initial: boolean): string {
  const count = rows.count;
  if (count === 0) return '';
  const open = markers ? LABELS['aw:value']! : '';
  const end = endText('', initial);
  const namespace = region.namespace;
  const ids = writingCreations() ? region.printedRowIds() : undefined;
  const text = initial ? writtenInitialText : writtenText;
  const print = rows.program.print!;
  const write = print.write!;
  const plan = planFor(print, namespace);
  const statics = plan.statics;
  const element = plan.element as unknown as Parameters<typeof write>[3];
  const classTag = plan.classTag;
  const values = rows.values;
  const stride = rows.stride;
  let out = '';

  if (ids === undefined) {
    if (open === '' && end === '') {
      for (let i = 0, o = 0; i < count; i++, o += stride) {
        out += write(values, statics, text, element, markers, classTag, o);
      }
    } else {
      for (let i = 0, o = 0; i < count; i++, o += stride) {
        out += `${open}${write(values, statics, text, element, markers, classTag, o)}${end}`;
      }
    }
    return out;
  }

  const head = flat(`${open}<!--[${ids.before}`);
  const tail = flat(`${ids.after}${plan.suffix}-->`);
  const first = ids.first;
  if (end === '') {
    for (let i = 0, o = 0; i < count; i++, o += stride) {
      out += `${head}${first + i}${tail}${write(values, statics, text, element, markers, classTag, o)}`;
    }
  } else {
    for (let i = 0, o = 0; i < count; i++, o += stride) {
      out += `${head}${first + i}${tail}${write(values, statics, text, element, markers, classTag, o)}${end}`;
    }
  }
  return out;
}

/** Flat-buffered HTML for a printable server `viewRowList` (`ViewRows.printed`). */
function printedViewRowsHtml(holder: ViewRows, printed: PrintedRowBuffer, markers: boolean, initial: boolean): string {
  const count = printed.count;
  if (count === 0) return '';
  const text = initial ? writtenInitialText : writtenText;
  const print = printed.print;
  const write = print.write!;
  const plan = planFor(print, holder.namespace);
  const statics = plan.statics;
  const element = plan.element as unknown as Parameters<typeof write>[3];
  const classTag = plan.classTag;
  const values = printed.values;
  const stride = printed.stride;
  const indices = printed.indices;
  let out = '';

  const scope = writingCreations() ? holder.scope : undefined;
  if (scope === undefined) {
    for (let i = 0, o = 0; i < count; i++, o += stride) {
      out += write(values, statics, text, element, markers, classTag, o);
    }
    return out;
  }

  const head = flat(`<!--[${scope.id}r`);
  const tail = flat(`:0${plan.suffix}-->`);
  if (indices === null) {
    for (let i = 0, o = 0; i < count; i++, o += stride) {
      out += `${head}${i}${tail}${write(values, statics, text, element, markers, classTag, o)}`;
    }
  } else {
    for (let i = 0, o = 0; i < count; i++, o += stride) {
      out += `${head}${indices[i]!}${tail}${write(values, statics, text, element, markers, classTag, o)}`;
    }
  }
  return out;
}

/** Build individual `ServerView` nodes on demand for streaming or `textContent` of a flat-printed `ViewRows`. */
function materializePrintedViewRows(holder: ViewRows, printed: PrintedRowBuffer): ServerNode[] {
  const nodes: ServerNode[] = new Array(printed.count);
  const print = printed.print;
  const stride = printed.stride;
  const values = printed.values;
  const scope = holder.scope;
  const indices = printed.indices;
  const slice = new Array<unknown>(stride);
  for (let i = 0, o = 0; i < printed.count; i++, o += stride) {
    for (let s = 0; s < stride; s++) slice[s] = values[o + s];
    const id = scope === undefined ? undefined : `${scope.id}r${indices === null ? i : indices[i]!}:0`;
    const row = new ViewNode(print.template, holder.namespace, id, undefined);
    print.fill(slice, row);
    nodes[i] = row as unknown as ServerNode;
  }
  return nodes;
}

/**
 * A list's printed rows (`ViewRegion.printedRows`), each as its row region would print: its opening
 * comment, its view numbered as its mount's clone, its empty end text. The comment and the start
 * of the numbers are joined once for the list, so a written row adds only its count, the number's
 * end, and its HTML: a string made of fewer pieces is cheaper to make and to encode.
 */
function printedRowsHtml(region: ViewRegion, rows: readonly CapturedRender[], markers: boolean, initial: boolean): string {
  const open = markers ? LABELS['aw:value']! : '';
  const end = endText('', initial);
  const namespace = region.namespace;
  const ids = writingCreations() ? region.printedRowIds() : undefined;
  const text = initial ? writtenInitialText : writtenText;
  let out = '';
  let print: PrintedProgram | null = null;
  let plan: PrintPlan | null = null;
  let statics: readonly string[] = NO_STATICS;
  let element!: Parameters<NonNullable<PrintedProgram['write']>>[3];
  let classTag!: PrintPlan['classTag'];
  let tail = '';
  const head = ids === undefined ? open : flat(`${open}<!--[${ids.before}`);
  const first = ids === undefined ? 0 : ids.first;
  for (let index = 0; index < rows.length; index++) {
    const captured = rows[index]!;
    const next = captured.program.print!;
    const write = next.write;
    if (write === undefined) {
      out += open + printedView(captured, ids === undefined ? undefined : region.printedRowId(index), namespace).toString(markers, initial) + end;
      continue;
    }
    if (next !== print || plan === null) {
      print = next;
      plan = planFor(next, namespace);
      statics = plan.statics;
      element = plan.element as unknown as typeof element;
      classTag = plan.classTag;
      tail = ids === undefined ? '' : flat(`${ids.after}${plan.suffix}-->`);
    }
    const row = write(captured.values, statics, text, element, markers, classTag, 0);
    if (ids === undefined) {
      out += head === '' && end === '' ? row : `${head}${row}${end}`;
    } else if (end === '') {
      out += `${head}${first + index}${tail}${row}`;
    } else {
      out += `${head}${first + index}${tail}${row}${end}`;
    }
  }
  return out;
}

/** The view each template's rows kept as values are filled into to print, by namespace. */
const printViews = new WeakMap<CompiledView, ViewNode>();

/**
 * A row kept as its values (`runtime/src/view-region.ts`, `printed`, `printedRows`), as its mount
 * would have left its view: the template's print view, emptied, numbered `id` as the mount's clone,
 * then given the mount's writes (`PrintedProgram.fill`). One view serves every row of a template,
 * so what reads it reads it at once: a row holds only primitives, so filling it again gives the
 * same view.
 */
function printedView(captured: CapturedRender, id: string | undefined, namespace: 'html' | 'svg'): ViewNode {
  const print = captured.program.print!;
  const compiledView = compiled(print.template, namespace);
  let view = printViews.get(compiledView);
  if (view === undefined) {
    view = new ViewNode(print.template, namespace, undefined, undefined);
    printViews.set(compiledView, view);
  }
  view.refill(id, print.template.records);
  print.fill(captured.values, view);
  return view;
}

/**
 * A written row's template as its writer takes it (`PrintedProgram.write`): the constant HTML
 * between its cuts, the suffix of its root's number, and a fresh record for an element's hole.
 */
/** Precomputed open-tag pieces for an element whose sole dynamic site is one plain attribute. */
export interface AttrTagPlan {
  readonly bare: string;
  readonly prefix: string;
  readonly suffix: string;
  readonly boolOpen: string;
  readonly trueOpen: string;
  readonly falseOpen: string;
}

/**
 * Per-hole cache slot for `AttrTagPlan`. Structurally identical templates share one plan even when
 * different writers bind different attributes to hole `k`, so cache hits must match both `attrName`
 * and `nextStatic`. The first `(attrName, nextStatic)` pair sits inline with zero allocations; any
 * additional pairs on a shared template spill into `extra`.
 */
export interface AttrTagCacheSlot {
  readonly attrName: string;
  readonly nextStatic: number;
  readonly plan: AttrTagPlan;
  extra?: Map<string, AttrTagPlan>;
}

export function cachedAttrTagMiss(
  slots: (AttrTagCacheSlot | undefined)[],
  k: number,
  attrName: string,
  nextStatic: number,
  tag: string,
  namespace: string,
  statics: readonly string[],
  nextStaticHtml: string,
  info: TagInfo,
  value: unknown,
): string {
  const slot = slots[k];
  if (slot !== undefined) {
    const key = `${nextStatic}\0${attrName}`;
    let extra = slot.extra;
    if (extra === undefined) slot.extra = extra = new Map();
    let plan = extra.get(key);
    if (plan === undefined) {
      plan = buildAttrTagPlan(tag, namespace, statics, attrName, nextStaticHtml, info);
      extra.set(key, plan);
    }
    return writeAttrTag(plan, value);
  }
  const plan = buildAttrTagPlan(tag, namespace, statics, attrName, nextStaticHtml, info);
  slots[k] = { attrName, nextStatic, plan };
  return writeAttrTag(plan, value);
}

export function buildAttrTagPlan(
  tag: string,
  namespace: string,
  statics: readonly string[],
  attrName: string,
  nextStatic: string,
  info?: TagInfo,
): AttrTagPlan {
  assertAttributeName(attrName);
  const isHtml = namespace === HTML_NAMESPACE;
  const attrKey = isHtml ? attrName.toLowerCase() : attrName;
  const resolved = info ?? tagInfo(tag, namespace);
  const staticOpen = statics.length === 0
    ? resolved.open
    : staticElement(tag, namespace, statics).openTag(false);
  const openHead = staticOpen.slice(0, -1);
  const bare = flat(staticOpen + nextStatic);
  const prefix = flat(`${openHead} ${attrKey}="`);
  const suffix = flat(`">${nextStatic}`);
  const boolOpen = flat(`${openHead} ${attrKey}>${nextStatic}`);
  // `true` and `false` are written as the browser's attribute sites write them.
  const openFor = (value: boolean) => {
    const text = booleanText(attrName, value, isHtml);
    if (text === null) return bare;
    return text === '' ? boolOpen : flat(`${prefix}${text}${suffix}`);
  };
  return { bare, prefix, suffix, boolOpen, trueOpen: openFor(true), falseOpen: openFor(false) };
}

export function writeAttrTag(plan: AttrTagPlan, value: unknown): string {
  if (typeof value === 'number') return plan.prefix + value + plan.suffix;
  if (typeof value === 'string') return value === '' ? plan.boolOpen : plan.prefix + escapeAttribute(value) + plan.suffix;
  if (value == null) return plan.bare;
  if (value === true) return plan.trueOpen;
  if (value === false) return plan.falseOpen;
  const text = textValue(value);
  return text === '' ? plan.boolOpen : plan.prefix + escapeAttribute(text) + plan.suffix;
}

interface PrintPlan {
  readonly statics: readonly string[];
  readonly suffix: string;
  element(k: number): ViewElement;
  classTag(k: number, value: unknown, nextStatic: number, attrName?: string): string;
}

/** Each compiled view's plans by their cuts, made at a first written row: each set is checked. */
const printPlans = new WeakMap<CompiledView, Map<string, PrintPlan>>();

/**
 * The plan for a written row of `view`: its segments after its root's number, the constant ones
 * joined, cut where the writer puts a value. The cuts must be the view's own: a text hole's `TEXT`,
 * a record's `OPEN`, in order. A record's `CLOSE` is its end tag, since no site of a written row
 * gives an element children (`compiler`, `emitPrintedWriter`). Anything else is a compiler bug, and
 * throws rather than print a page the browser's program would not make.
 */
function printPlan(view: CompiledView, cuts: readonly number[]): PrintPlan {
  let plans = printPlans.get(view);
  if (plans === undefined) printPlans.set(view, plans = new Map());
  const key = cuts.join(',');
  const known = plans.get(key);
  if (known !== undefined) return known;
  const mismatch = () => new Error(`auwla: a written row's cuts (${cuts.join(', ')}) are not its template's; this is a compiler bug`);
  const segments = view.segments;
  const root = segments[0];
  if (view.roots.length !== 1 || root === undefined || typeof root === 'string' || root.op !== ROOT) throw mismatch();
  const statics = [''];
  let cut = 0;
  for (let index = 1; index < segments.length; index++) {
    const segment = segments[index]!;
    if (typeof segment === 'string') {
      statics[cut] += segment;
    } else if (segment.op === CLOSE) {
      statics[cut] += segment.end;
    } else if ((segment.op === TEXT && segment.suffix === null || segment.op === OPEN && segment.plain) && segment.k === cuts[cut]) {
      cut++;
      statics.push('');
    } else if (segment.op === OPEN && segment.plain && segment.info.tag !== 'form') {
      statics[cut] += segment.open;
    } else {
      throw mismatch();
    }
  }
  if (cut !== cuts.length) throw mismatch();
  const holes = view.holes;
  const infos: TagInfo[] = [];
  const flatStatics = statics.map(flat);
  const reusable: (ViewElement | undefined)[] = [];
  const openNext: (string | undefined)[] = [];
  const classPrefix: (string | undefined)[] = [];
  const classSuffix: (string | undefined)[] = [];
  const attrPlans: (AttrTagCacheSlot | undefined)[] = [];
  const plan: PrintPlan = {
    // Each row links these into the page: one piece each (`flat`).
    statics: flatStatics,
    suffix: root.suffix,
    element(k) {
      const hole = holes[k]!;
      let record = reusable[k];
      if (record === undefined) {
        record = new ViewElement(hole.tag, hole.namespace, infos[k] ??= tagInfo(hole.tag, hole.namespace));
        reusable[k] = record;
      } else {
        record.reset();
      }
      const ownStatics = hole.statics;
      for (let index = 0; index < ownStatics.length; index += 2) {
        record.setAttribute(ownStatics[index]!, ownStatics[index + 1]!);
      }
      return record;
    },
    classTag(k, value, nextStatic, attrName) {
      if (attrName !== undefined) {
        const slot = attrPlans[k];
        if (slot !== undefined && slot.attrName === attrName && slot.nextStatic === nextStatic) {
          return writeAttrTag(slot.plan, value);
        }
        const hole = holes[k]!;
        return cachedAttrTagMiss(
          attrPlans,
          k,
          attrName,
          nextStatic,
          hole.tag,
          hole.namespace,
          hole.statics,
          flatStatics[nextStatic]!,
          infos[k] ??= tagInfo(hole.tag, hole.namespace),
          value,
        );
      }
      if (value === '' || value == null || value === false) {
        const cached = openNext[nextStatic];
        if (cached !== undefined) return cached;
        const hole = holes[k]!;
        const info = infos[k] ??= tagInfo(hole.tag, hole.namespace);
        return openNext[nextStatic] = flat(info.open + flatStatics[nextStatic]!);
      }
      const normalized = typeof value === 'string' ? value.trim() : classValue(value);
      if (normalized === '') {
        const cached = openNext[nextStatic];
        if (cached !== undefined) return cached;
        const hole = holes[k]!;
        const info = infos[k] ??= tagInfo(hole.tag, hole.namespace);
        return openNext[nextStatic] = flat(info.open + flatStatics[nextStatic]!);
      }
      const hole = holes[k]!;
      const info = infos[k] ??= tagInfo(hole.tag, hole.namespace);
      const prefix = classPrefix[k] ??= flat(`<${info.tag} class="`);
      const suffix = classSuffix[nextStatic] ??= flat(`">${flatStatics[nextStatic]!}`);
      return `${prefix}${escapeAttribute(normalized)}${suffix}`;
    },
  };
  plans.set(key, plan);
  return plan;
}

/**
 * How a written row prints a text site's value: as its hole prints the fill's `textValue(value)`
 * (`endText`), with and without initial bindings. A string is its own text; a number's has no
 * character to escape and is never empty, so it is printed as it is.
 */
export function writtenText(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '' : escapeHtml(value);
  if (typeof value === 'number') return String(value);
  if (value == null || typeof value === 'boolean') return '';
  return escapeHtml(String(value));
}
function writtenInitialText(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '<!--aw:empty-->' : escapeHtml(value);
  if (typeof value === 'number') return String(value);
  if (value == null || typeof value === 'boolean') return '<!--aw:empty-->';
  const text = String(value);
  return text === '' ? '<!--aw:empty-->' : escapeHtml(text);
}

/** The plan last used, by program and namespace: a list's rows are mostly of one program. */
let lastPrint: PrintedProgram | null = null;
let lastNamespace: 'html' | 'svg' = 'html';
let lastPlan: PrintPlan | null = null;

/** A written program's plan in `namespace` (`printPlan`), the last one kept at hand. */
export function planFor(print: PrintedProgram, namespace: 'html' | 'svg'): PrintPlan {
  if (print === lastPrint && namespace === lastNamespace && lastPlan !== null) return lastPlan;
  const plan = printPlan(compiled(print.template, namespace), print.cuts!);
  lastPrint = print;
  lastNamespace = namespace;
  lastPlan = plan;
  return plan;
}

/**
 * A printed row's HTML, numbered `id` (given only while the page is numbered, `writingCreations`):
 * written from its values when its program has a writer, otherwise its print view's, filled.
 */
export function rowHtml(captured: CapturedRender, id: string | undefined, namespace: 'html' | 'svg', markers: boolean, initial: boolean): string {
  const print = captured.program.print!;
  const write = print.write;
  if (write === undefined) return printedView(captured, id, namespace).toString(markers, initial);
  const plan = planFor(print, namespace);
  const mark = id === undefined ? '' : '<!--[' + id + plan.suffix + '-->';
  // A record answers the Element API the browser's setters use (`element-record.ts`).
  const element = plan.element as unknown as Parameters<typeof write>[3];
  return mark + write(captured.values, plan.statics, initial ? writtenInitialText : writtenText, element, markers, plan.classTag, 0);
}

/**
 * A printed row's root element as streaming walks it (`ViewNode.streamParts`): it fills the print
 * view again each time it is written, since other rows share that view.
 */
class PrintedPart implements StreamNode {
  readonly nodeType = 1;
  readonly firstChild = null;
  readonly nextSibling = null;

  constructor(
    private readonly captured: CapturedRender,
    /**
     * The row's view's number, and the namespace it is filled in (`printedView`). Undefined in a
     * render that writes no numbers: such a part is only read for its element (`Reading`).
     */
    private readonly id: string | undefined,
    private readonly namespace: 'html' | 'svg',
    private readonly root: number,
    readonly creation: string,
    readonly namespaceURI: string,
  ) {}

  streamParts(): StreamNode[] {
    return [];
  }

  toString(markers: boolean, initialTexts = false): string {
    // A written row has one root, so its root's HTML is the row's.
    if (this.captured.program.print!.write !== undefined) {
      return rowHtml(this.captured, writingCreations() ? this.id : undefined, this.namespace, markers, initialTexts);
    }
    return printedView(this.captured, this.id, this.namespace).writeRoot(this.root, markers, initialTexts);
  }

  /** Its element, read later (`<head>`): from a view of its own, which no other row refills. */
  elements(into: Element[]): void {
    const print = this.captured.program.print!;
    const view = new ViewNode(print.template, this.namespace, this.id, undefined);
    print.fill(this.captured.values, view);
    into.push(view.rootElement(this.root));
  }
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
    for (const node of nodes) out += (node as unknown as ServerNode).toString(markers, initial);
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
export class ViewPrepared implements ServerNode, StreamNode {
  readonly nodeType = 1;
  parentNode: ViewElement | null = null;
  readonly previousSibling = null;
  readonly nextSibling = null;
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
    for (const node of this.shown) elementsOf(node as unknown as ServerNode, into);
  }

  streamParts(): StreamNode[] {
    return this.shown as unknown as StreamNode[];
  }

  toString(markers: boolean, initialTexts = false): string {
    if (this.removed) return '';
    return rangeHtml(this.label, this.openId, this.closeId, this.shown, markers, initialTexts, writingCreations());
  }

  appendChild(child: ServerNode): ServerNode { return child; }
  insertBefore(node: ServerNode): ServerNode { return node; }
  removeChild(child: ServerNode): ServerNode { return child; }

  cloneNode(): ServerNode {
    throw new Error('auwla: a prepared region is not cloned');
  }
}

/** The elements `node` puts at its level: itself, or what a view or a prepared region shows there. */
function elementsOf(node: ServerNode, into: Element[]): void {
  if (node instanceof ViewNode) into.push(...node.elements());
  else if (node instanceof PrintedPart) node.elements(into);
  else if (node instanceof ViewPrepared) node.elements(into);
  else if (node instanceof ViewElement) into.push(node as unknown as Element);
}

/** A creation's number in front of what it prints, as `numbered` writes a node's. */
function mark(id: string | undefined, html: string): string {
  if (id === undefined) return html;
  return html === '' ? `<!--[${id}/-->` : `<!--[${id}-->${html}`;
}

function flatRowCaptured(rows: FlatRenderList, offset: number): CapturedRender {
  const { program, values, stride, keyIndex } = rows;
  const slice = values.slice(offset, offset + stride);
  return {
    program,
    values: slice,
    key: keyIndex === null ? undefined : slice[keyIndex],
    bounded: false,
    verifiedAt: undefined,
  };
}

/** The text a region holds, as `textContent` reads the nodes a browser's slot would hold. */
function regionText(region: ViewRegion): string {
  let text = '';
  const nodes = region.nodes;
  if (nodes !== null) for (const node of nodes) text += node.textContent ?? '';
  if (region.printed !== null) text += printedView(region.printed, region.printedId, region.namespace).textContent;
  const rows = region.rows;
  if (rows !== null) for (const row of rows) text += regionText(row);
  const printedRows = region.printedRows;
  if (printedRows !== null) {
    // A printed row's end text is empty.
    for (let index = 0; index < printedRows.length; index++) {
      text += printedView(printedRows[index]!, region.printedRowId(index), region.namespace).textContent;
    }
  }
  const flatRows = region.flatRows;
  if (flatRows !== null) {
    for (let index = 0, o = 0; index < flatRows.count; index++, o += flatRows.stride) {
      text += printedView(flatRowCaptured(flatRows, o), region.printedRowId(index), region.namespace).textContent;
    }
  }
  return text + region.text;
}

/**
 * Why a caller walks a hole's contents.
 *
 * - `stream`: the parts streaming sends (`stream-regions.ts`). A printed row in a render that
 *   writes no numbers streams nothing, so it is left out.
 * - `elements`: the elements a `<head>` block shows (`ViewNode.elements`). Every printed row
 *   counts, numbered or not: a static `<title>` is printed, not mounted, and is still the page's.
 */
type Reading = 'stream' | 'elements';

/** The nodes a region holds, in order (`Reading`). */
function regionParts(region: ViewRegion, into: StreamNode[], reading: Reading): StreamNode[] {
  const nodes = region.nodes;
  if (nodes !== null) for (const node of nodes) into.push(node as unknown as StreamNode);
  if (region.printed !== null) printedParts(region.printed, region.printedId, region.namespace, into, reading);
  const rows = region.rows;
  if (rows !== null) for (const row of rows) regionParts(row, into, reading);
  const printedRows = region.printedRows;
  if (printedRows !== null) {
    for (let index = 0; index < printedRows.length; index++) {
      printedParts(printedRows[index]!, region.printedRowId(index), region.namespace, into, reading);
    }
  }
  const flatRows = region.flatRows;
  if (flatRows !== null) {
    for (let index = 0, o = 0; index < flatRows.count; index++, o += flatRows.stride) {
      printedParts(flatRowCaptured(flatRows, o), region.printedRowId(index), region.namespace, into, reading);
    }
  }
  return into;
}

/**
 * A printed row's root elements, as streaming walks a mounted view's (`ViewNode.streamParts`): each
 * a part numbered as the view's root would be. An unnumbered row streams nothing, so streaming
 * gets none of its parts; reading elements gets them all (`Reading`).
 */
function printedParts(
  captured: CapturedRender,
  id: string | undefined,
  namespace: 'html' | 'svg',
  into: StreamNode[],
  reading: Reading,
): void {
  if (id === undefined && reading === 'stream') return;
  const view = compiled(captured.program.print!.template, namespace);
  view.roots.forEach((root, index) => {
    if (!root.element) return;
    // An unnumbered part is only read for its element, which needs no creation number.
    const creation = id === undefined ? '' : id + root.suffix;
    into.push(new PrintedPart(captured, id, namespace, index, creation, view.holes[root.k]!.namespace));
  });
}

// ---------------------------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------------------------

/** The value a `<select>` above was given, while its options are written. */
let selecting: { readonly value?: string; readonly values?: ReadonlySet<string>; matched: boolean } | null = null;

const TAGS = /<[^>]*>/g;
const ENTITIES = /&(amp|lt|gt|quot);/g;
const ENTITY_TEXT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };

/** The text of written HTML: what `textContent` reads from the nodes it would make. */
export function textOfHtml(html: string): string {
  return html.replace(TAGS, '').replace(ENTITIES, (_entity, name: string) => ENTITY_TEXT[name]!);
}

export class ViewNode implements ServerNode, ServerView {
  readonly nodeType = 1;
  parentNode: ViewElement | null = null;
  readonly previousSibling = null;
  readonly nextSibling = null;
  readonly firstChild = null;
  readonly lastChild = null;

  readonly v: unknown[];
  s: ServerView['s'] = null;
  private readonly view: CompiledView;

  constructor(
    template: ViewTemplate,
    namespace: 'html' | 'svg',
    /** This clone's creation number, when the render writes numbers; a print view's row's. */
    private id: string | undefined,
    /** The numbering it was cloned under (`ServerView.c`). */
    readonly c: Creations | undefined,
  ) {
    this.view = compiled(template, namespace);
    this.v = new Array(this.view.holes.length);
  }

  t(k: number, text: string): void {
    const content = this.v[k];
    // A region in the hole prints the text as its end text, where the browser's anchor holds it.
    if (content instanceof ViewRegion) content.text = text;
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

  /** Empties a print view for the next row (`printedView`), numbered as that row's mount's clone. */
  refill(id: string | undefined, records: readonly number[]): void {
    this.id = id;
    // Every fill writes the same texts, so only the records, which start from the template's
    // attributes, are made again.
    for (let index = 0; index < records.length; index++) this.v[records[index]!] = undefined;
  }

  /** Root `index`'s HTML, numbered as the whole view's is. */
  writeRoot(index: number, markers: boolean, initial: boolean): string {
    const root = this.view.roots[index]!;
    return this.writeExtent(markers, initial, root.from, root.to);
  }

  /** Root `index` read as an element (`elements`). */
  rootElement(index: number): Element {
    return this.rootTag(this.view.roots[index]!) as unknown as Element;
  }

  get textContent(): string {
    return this.textOf(0, this.view.segments.length);
  }

  appendChild(child: ServerNode): ServerNode { return child; }
  insertBefore(node: ServerNode): ServerNode { return node; }
  removeChild(child: ServerNode): ServerNode { return child; }
  remove(): void { this.parentNode?.removeChild(this); }

  cloneNode(): ServerNode {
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
      if (root.element && this.id !== undefined) {
        parts.push(new ViewPart(this, root, this.id + root.suffix, this.view.holes[root.k]!.namespace));
      }
      else this.holeContents(root.k, root.end, parts);
    }
    return parts;
  }

  /** The nodes holes `[from, to)` hold: what their region records show (`Reading`). */
  holeContents(from: number, to: number, into: StreamNode[], reading: Reading = 'stream'): StreamNode[] {
    for (let k = from; k < to; k++) {
      const content = this.v[k];
      if (content instanceof ViewRegion) {
        regionParts(content, into, reading);
        continue;
      }
      if (content instanceof ViewFused) {
        for (const region of content.regions) regionParts(region, into, reading);
        continue;
      }
      if (content instanceof ViewRows) {
        if (content.printed !== null) {
          for (const node of materializePrintedViewRows(content, content.printed)) into.push(node as unknown as StreamNode);
        } else {
          for (const row of content.list.committed()) into.push(row.entry.node as unknown as StreamNode);
        }
        continue;
      }
      if (content instanceof ViewLeaf) {
        into.push(content.node as unknown as StreamNode);
        continue;
      }
      if (content instanceof ViewCond) {
        for (const node of content.nodes ?? []) into.push(node as unknown as StreamNode);
      }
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
      for (const node of this.holeContents(root.k, root.end, [], 'elements')) elementsOf(node as unknown as ServerNode, elements);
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
        case OPEN: {
          // Most records only change the start tag: written here, without the checks `open` makes.
          const record = this.v[segment.k] as ViewElement | undefined;
          if (segment.plain && record !== undefined && record.innerHTML === undefined && !record.childrenReplaced) {
            out += record.openTag(markers);
            break;
          }
          out += this.open(segment, markers, initial, id);
          // An element whose record replaced its children, a raw text element, or a select choosing
          // its option was written with its children.
          if (this.wroteChildren) {
            this.wroteChildren = false;
            index = segment.close - 1;
          }
          break;
        }
        case CLOSE: {
          // A record that appended nothing ends as its template does.
          const record = this.v[segment.k] as ViewElement | undefined;
          if (record === undefined || (record.firstChild === null && !record.childrenReplaced)) out += segment.end;
          else out += this.close(segment, markers, initial);
          break;
        }
      }
    }
    return out;
  }

  private text(segment: TextOp, markers: boolean, initial: boolean, id: string | undefined): string {
    const content = this.v[segment.k];
    if (content instanceof ViewLeaf) {
      // A static leaf component replaced its placeholder in place (`_text.replaceWith(_leaf.node)`).
      return (content.node as unknown as ServerNode).toString(markers, initial);
    }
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
      if (content.printed !== null) {
        before = printedViewRowsHtml(content, content.printed, markers, initial);
      } else {
        for (const row of content.list.committed()) before += (row.entry.node as unknown as ServerNode).toString(markers, initial);
      }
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

    // A select given a value chooses its matching option(s), wherever the options come from:
    // the template, a list, a region.
    const value = tag === 'select' ? record?.selectedValue : undefined;
    if (value !== undefined) {
      const saved = selecting;
      selecting = typeof value === 'string'
        ? { value, matched: false }
        : { values: value, matched: false };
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

  /** Single select: first option matching value; multiple select: every option in `values`. */
  private chooseOption(segment: OpenOp, record: ViewElement | undefined): boolean {
    const choice = selecting!;
    const value = (record !== undefined ? record.getAttribute('value') : segment.value)
      ?? this.textOf(segment.at + 1, segment.close).replace(/[\t\n\f\r ]+/g, ' ').trim();
    if (choice.values !== undefined) {
      return choice.values.has(value);
    }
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
        if (content instanceof ViewRegion) text += regionText(content);
        else if (content instanceof ViewFused) for (const region of content.regions) text += regionText(region);
        else if (content instanceof ViewRows) {
          if (content.printed !== null) {
            for (const node of materializePrintedViewRows(content, content.printed)) text += node.textContent ?? '';
          } else {
            for (const row of content.list.committed()) text += row.entry.node.textContent ?? '';
          }
        }
        else if (content instanceof ViewLeaf) text += (content.node as unknown as { textContent?: string }).textContent ?? '';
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

  constructor(
    private readonly view: ViewNode,
    private readonly root: RootExtent,
    readonly creation: string,
    readonly namespaceURI: string,
  ) {}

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
class ViewHtml implements ServerNode {
  readonly nodeType = 1;
  parentNode: ViewElement | null = null;
  readonly previousSibling = null;
  readonly nextSibling = null;
  readonly firstChild = null;
  readonly lastChild = null;
  readonly textContent = null;

  constructor(private readonly write: () => string) {}

  toString(): string {
    return numbered(this, this.write());
  }

  appendChild(child: ServerNode): ServerNode { return child; }
  insertBefore(node: ServerNode): ServerNode { return node; }
  removeChild(child: ServerNode): ServerNode { return child; }

  cloneNode(): ServerNode {
    const snapshot = this.write();
    return new ViewHtml(() => snapshot);
  }
}

const HTML_WRITER = Object.freeze({
  create: (write: () => string) => new ViewHtml(write) as unknown as Node,
});

/** What a server program never makes through its document: every node it prints is a record. */
function noNode(kind: string): never {
  throw new Error(`auwla: a server program creates no ${kind} through the document; it renders views (\`routedEnvironment: 'server'\`)`);
}

/**
 * A render's document: views for the server program's templates, records for what it makes
 * itself, and a page's HTML (`htmlWriter`). Until 2026-12-12 it was the string document, a DOM of
 * strings; the server's programs had stopped making its nodes.
 */
class ServerDocument implements DocumentLike, ViewDocument {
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
   * fields (`runtime/src/server-form-action.ts`), appended to the form's record.
   */
  createElement(tagName: string): Element {
    return new ViewElement(tagName) as unknown as Element;
  }

  createElementNS(namespaceURI: string, qualifiedName: string): Element {
    return new ViewElement(qualifiedName, namespaceURI) as unknown as Element;
  }

  createTextNode(): Text {
    return noNode('text node');
  }

  createComment(): Comment {
    return noNode('comment');
  }

  createDocumentFragment(): DocumentFragment {
    return noNode('fragment');
  }

  getElementById(): Element | null {
    return null;
  }
}

const SERVER_DOCUMENT = new ServerDocument();
const STRING_TIER = Object.freeze({ mode: 'server-string' as const, document: SERVER_DOCUMENT });
const SYNC_STRING_TIER = Object.freeze({ mode: 'server-string' as const, document: SERVER_DOCUMENT, synchronous: true as const });

/** One string tier shared by result and stream rendering. */
export function stringTier(synchronous = false) {
  return synchronous ? SYNC_STRING_TIER : STRING_TIER;
}

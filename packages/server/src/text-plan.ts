/**
 * text-plan.ts — how a page written as text prints (`runtime/src/text-view.ts`, `wiki/compiler/server-html.md`).
 *
 * A text program evaluates its sites and joins their values with its template's constant HTML. This
 * module gives it that HTML, cut where the program writes (`TextTemplate.cuts`), and prints what is
 * not a plain text: records, printed rows, regions, a select's options. The escaping, start tags and
 * numbering are the view's own (`view.ts`, `element-record.ts`), so both print the same HTML.
 */
import type {
  FlatRenderList, TemplateNode, TextElement, TextPlan, TextPrinter, TextTemplate, ViewRegion,
} from '@auwla/runtime';
import { classValue, NEXT_ROW } from '@auwla/runtime/server';
import { escapeAttribute, escapeHtml, normalizeAttributePairs, rawText, tagInfo, ViewElement, type TagInfo } from './element-record';
import {
  cachedAttrTagMiss, flat, HTML_NAMESPACE, madeWrapperMark, planFor, regionContent, rowHtml, staticElement, SVG_NAMESPACE, textOfHtml, writeAttrTag, writtenText, type AttrTagCacheSlot,
} from './view';

/** What `element(k)`, `classTag(k)` and `n(k)` need to know about a node. */
interface Hole {
  readonly tag: string;
  readonly namespace: string;
  readonly statics: readonly string[];
  /** The namespace content in this place takes; null at a root, which takes its place's. */
  readonly content: 'html' | 'svg' | null;
}

function isRawText(tag: string): boolean {
  return tag === 'script' || tag === 'style';
}

function compileText(template: TextTemplate, namespace: 'html' | 'svg'): TextPlan {
  const { cuts } = template;
  const statics = [''];
  const holes: Hole[] = [];
  const several = template.roots.length > 1;
  const cut = (): void => { statics.push(''); };
  const put = (html: string): void => { statics[statics.length - 1] += html; };

  /** `raw`: inside a `<script>` or `<style>` the program writes, whose text it escapes whole. */
  const visit = (node: TemplateNode, own: 'html' | 'svg', content: Hole['content'], root: boolean, raw: boolean): void => {
    const kind = cuts[holes.length];
    if (kind === undefined) throw new Error('auwla: a text template has more nodes than its program; this is a compiler bug');

    if (node === null || typeof node === 'string') {
      holes.push({ tag: '', namespace: '', statics: [], content });
      if (kind !== '.') {
        cut();
        return;
      }
      // A constant root text carries the view's number.
      if (root) cut();
      if (node !== null) put(raw ? node : escapeHtml(node));
      return;
    }

    const tag = node[0];
    const space = tag === 'svg' ? 'svg' : own;
    const elementNamespace = space === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE;
    const attributes = node[1] === 0 ? [] : node[1];
    holes.push({ tag, namespace: elementNamespace, statics: attributes, content });
    if (root) cut();

    const element = staticElement(tag, elementNamespace, attributes);
    const info = element.tag;
    if (kind === '.') put(element.openTag(false));
    else cut();
    const inner = tag === 'foreignObject' ? 'html' : space;
    // The element's own namespace, as a browser's slot reads it from its anchor's parent.
    const childContent = tag === 'foreignObject' ? 'html' : elementNamespace === SVG_NAMESPACE ? 'svg' : 'html';
    const rawInside = isRawText(info.tag);
    if (rawInside && kind !== 'h') {
      // Nothing in it changes: its text is written as the view writes it.
      let text = '';
      for (let index = 2; index < node.length; index++) {
        holes.push({ tag: '', namespace: '', statics: [], content: childContent });
        text += node[index] as string;
      }
      put(rawText(info.tag, text));
    } else {
      for (let index = 2; index < node.length; index++) {
        visit(node[index] as TemplateNode, inner, childContent, false, rawInside);
      }
    }
    if (kind === 'h') cut();
    if (!(info.isVoid && node.length === 2)) put(`</${info.tag}>`);
  };

  const roots = template.roots.map((root, index) => {
    visit(root, namespace, null, true, false);
    const suffix = several ? `.${index}` : '';
    return Array.isArray(root) ? suffix + madeWrapperMark(root[0]) : suffix;
  });
  if (holes.length !== cuts.length) throw new Error('auwla: a text template has fewer nodes than its program; this is a compiler bug');
  return new Plan(statics.map(flat), roots, roots.length === 1 && roots[0] === '' && Array.isArray(template.roots[0]), holes);
}

class Plan implements TextPlan {
  private readonly infos: (TagInfo | undefined)[] = [];
  private readonly normalizedStatics: (readonly string[] | undefined)[] = [];
  /** `<div class="`, per element, and `">…`, per constant after it. */
  private readonly classOpen: (string | undefined)[] = [];
  private readonly classClose: (string | undefined)[] = [];
  private readonly bare: (string | undefined)[] = [];
  private readonly attrPlans: (AttrTagCacheSlot | undefined)[] = [];

  constructor(
    readonly statics: readonly string[],
    readonly roots: readonly string[],
    readonly oneNode: boolean,
    private readonly holes: readonly Hole[],
  ) {}

  private info(k: number): TagInfo {
    return this.infos[k] ??= tagInfo(this.holes[k]!.tag, this.holes[k]!.namespace);
  }

  element(k: number): TextElement {
    const hole = this.holes[k]!;
    const { statics } = hole;
    if (statics.length === 0) {
      return new ViewElement(hole.tag, hole.namespace, this.info(k)) as unknown as TextElement;
    }
    const pairs = this.normalizedStatics[k] ??= normalizeAttributePairs(statics, hole.namespace);
    // A record answers the Element API the browser's setters use (`element-record.ts`).
    return new ViewElement(hole.tag, hole.namespace, this.info(k), pairs.slice()) as unknown as TextElement;
  }

  classTag(k: number, value: unknown, nextStatic: number, attrName?: string): string {
    if (attrName !== undefined) {
      const slot = this.attrPlans[k];
      if (slot !== undefined && slot.attrName === attrName && slot.nextStatic === nextStatic) {
        return writeAttrTag(slot.plan, value);
      }
      const hole = this.holes[k]!;
      return cachedAttrTagMiss(
        this.attrPlans,
        k,
        attrName,
        nextStatic,
        hole.tag,
        hole.namespace,
        hole.statics,
        this.statics[nextStatic]!,
        this.info(k),
        value,
      );
    }
    const name = typeof value === 'string' ? value.trim() : classValue(value);
    if (name === '') return this.bare[nextStatic] ??= flat(this.info(k).open + this.statics[nextStatic]!);
    const open = this.classOpen[k] ??= flat(`<${this.info(k).tag} class="`);
    const close = this.classClose[nextStatic] ??= flat(`">${this.statics[nextStatic]!}`);
    return open + escapeAttribute(name) + close;
  }

  n(k: number, inherited: 'html' | 'svg' | undefined): 'html' | 'svg' {
    return this.holes[k]!.content ?? inherited ?? 'html';
  }

  inside(k: number): boolean {
    return this.holes[k]!.content !== null;
  }
}

const OPTION = /<option((?:\s+[^\s"=>]+(?:="[^"]*")?)*)>([\s\S]*?)<\/option>/g;
/** One attribute of a start tag: its name, and its text. Another attribute's text can hold any words. */
const ATTRIBUTE = /\s+([^\s"=>]+)(?:="([^"]*)")?/g;
const ENTITIES = /&(amp|lt|gt|quot);/g;
const ENTITY_TEXT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };

function unescape(text: string): string {
  return text.replace(ENTITIES, (_entity, name: string) => ENTITY_TEXT[name]!);
}

/**
 * The options a `<select>`'s value chooses, wherever they come from (`view.ts`, `chooseOption`).
 * They are written before the select is, so the choice is made in their HTML, which this process
 * escaped: no attribute or text of theirs holds a `<`, `>` or `"` of its own.
 */
function chooseOptions(select: ViewElement, html: string): string {
  const chosen = select.selectedValue;
  if (chosen === undefined) return html;
  let matched = false;
  return html.replace(OPTION, (_option, attributes: string, body: string) => {
    let own: string | null = null;
    let kept = '';
    for (const [written, name, text] of attributes.matchAll(ATTRIBUTE)) {
      if (name === 'selected') continue;
      if (name === 'value') own = unescape(text ?? '');
      kept += written;
    }
    const value = own ?? textOfHtml(body).replace(/[\t\n\f\r ]+/g, ' ').trim();
    const selected = typeof chosen === 'string' ? !matched && value === chosen : chosen.has(value);
    matched ||= selected;
    return `<option${kept}${selected ? ' selected' : ''}>${body}</option>`;
  });
}

/** The name, attributes and text of each element at the top of written HTML (`runtime/src/head.ts`). */
function topElements(html: string): Element[] {
  const elements: Element[] = [];
  const tags = /<!--[\s\S]*?-->|<(\/?)([^\s/>]+)((?:\s+[^\s"=>]+(?:="[^"]*")?)*)>/g;
  let depth = 0;
  let open: { element: ViewElement; from: number } | null = null;
  for (let tag = tags.exec(html); tag !== null; tag = tags.exec(html)) {
    const name = tag[2];
    if (name === undefined) continue;
    if (tag[1] === '/') {
      depth--;
      if (depth === 0 && open !== null) {
        open.element.textContent = textOfHtml(html.slice(open.from, tag.index));
        open = null;
      }
      continue;
    }
    const top = depth === 0;
    const element = top ? new ViewElement(name) : null;
    if (element !== null) {
      for (const [, attribute, value] of tag[3]!.matchAll(ATTRIBUTE)) {
        element.setAttribute(attribute!, unescape(value ?? ''));
      }
      elements.push(element as unknown as Element);
    }
    if (tagInfo(name).isVoid) continue;
    if (element !== null) open = { element, from: tags.lastIndex };
    if (isRawText(name)) tags.lastIndex = html.indexOf(`</${name}`, tags.lastIndex);
    depth++;
  }
  return elements;
}

export const TEXT_PRINTER: TextPrinter = {
  plan(template, namespace) {
    return template[namespace] ??= compileText(template, namespace);
  },
  text: writtenText,
  region: (region: ViewRegion, markers) => regionContent(region, markers, false),
  row(captured, first, id, namespace, markers) {
    const { print } = captured.program;
    // One a view prints writes its own number.
    if (first === undefined || print!.write === undefined) return rowHtml(captured, id, namespace, markers, false);
    return `${first}${planFor(print!, namespace).suffix}-->${rowHtml(captured, undefined, namespace, markers, false)}`;
  },
  flatRows(rows: FlatRenderList, first, namespace, markers) {
    const { count, stride, values } = rows;
    const print = rows.program.print!;
    const write = print.write!;
    const plan = planFor(print, namespace);
    // A record answers the Element API the browser's setters use (`element-record.ts`).
    const element = plan.element as unknown as Parameters<typeof write>[3];
    let html = '';
    for (let row = 0, offset = 0; row < count; row++, offset += stride) {
      if (first !== undefined) html += row === 0 || plan.suffix !== '' ? `${first}${row}v${plan.suffix}-->` : NEXT_ROW;
      html += write(values, plan.statics, writtenText, element, markers, plan.classTag, offset);
    }
    return html;
  },
  // Only this module makes a text program's records.
  options: (select, html) => chooseOptions(select as unknown as ViewElement, html),
  raw: rawText,
  textOf: textOfHtml,
  elements: topElements,
};

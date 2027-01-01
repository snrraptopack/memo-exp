/**
 * Lightweight bridge for template adoption/numbering (`adoption.ts`). Browser-only apps never call
 * `adoptRoot()` or `numberedDocument()`, so `adoption.ts` is completely tree-shaken out.
 */
import type { Creations } from './adoption';
import type { DocumentLike } from './environment';
import type { TemplateNode } from './markup';

export interface AdoptionTemplateRuntime {
  unnumbered(document: DocumentLike): DocumentLike;
  adoptTemplate(creations: Creations, id: string, roots: readonly TemplateNode[], namespace: 'html' | 'svg'): Node | null;
  noteTemplate?(creations: Creations, id: string, clone: Node, count: number): void;
}

let active: AdoptionTemplateRuntime | null = null;
/**
 * What a server's element has that its template does not, kept while the page is taken over: the program is
 * about to write most of it again. What it has not written by the end is removed (`adoptRoot`).
 */
export interface ServerLeftovers {
  /** `src`, `srcset`, `sizes`, `poster` and `data` of media: taking one away and back loads it again. */
  readonly attributes: Map<Element, Set<string>>;
  /** What is inside an element the template gives no children: an `innerHTML` property wrote it. */
  readonly content: Map<Element, ChildNode[]>;
}

/** Null unless a server's page is being taken over. */
let leftovers: ServerLeftovers | null = null;

export function installAdoptionTemplateRuntime(runtime: AdoptionTemplateRuntime): void {
  active = active === null ? runtime : { ...active, ...runtime };
}

export function setServerLeftovers(next: ServerLeftovers | null): ServerLeftovers | null {
  const previous = leftovers;
  leftovers = next;
  return previous;
}

export function preserveAdoptedAttribute(element: Element, name: string): void {
  if (leftovers === null) return;
  const key = name.toLowerCase();
  let names = leftovers.attributes.get(element);
  if (names === undefined) {
    names = new Set();
    leftovers.attributes.set(element, names);
  }
  names.add(key);
}

export function consumeAdoptedAttribute(element: Element, name: string): void {
  if (leftovers === null) return;
  const names = leftovers.attributes.get(element);
  if (names === undefined) return;
  names.delete(name.toLowerCase());
  if (names.size === 0) leftovers.attributes.delete(element);
}

/** Keeps what the server's element holds. False when no page is being taken over. */
export function preserveAdoptedContent(element: Element): boolean {
  if (leftovers === null) return false;
  leftovers.content.set(element, [...element.childNodes]);
  return true;
}

/**
 * `html` with the characters that Markdown renderers and highlighters escape as the browser writes them:
 * in a text, quotes stand for themselves and `<`, `>` and `&` have a name.
 */
function asBrowserWrites(html: string): string {
  return html
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&#x3c;/gi, '&lt;')
    .replace(/&#x26;/gi, '&amp;')
    .replace(/(^|>)([^<]+)/g, (_, tagEnd: string, text: string) => (
      tagEnd + text.replace(/&quot;/g, '"').replace(/>/g, '&gt;')
    ));
}

/** Whether an element's content is what this HTML gives. False when that is not certain. */
function holdsHtml(element: Element, html: unknown): boolean {
  if (typeof html !== 'string') return false;
  const held = element.innerHTML;
  return held === html || held === asBrowserWrites(html);
}

/**
 * Sets an element's `innerHTML`. A server's element that already holds this HTML is left alone: the
 * browser would parse it again, and lose what was opened or typed in it. HTML the browser writes
 * differently from the program's text is set again, which is never wrong.
 */
export function setInnerHtml(element: Element, html: unknown): void {
  if (leftovers?.content.delete(element) === true && holdsHtml(element, html)) return;
  (element as { innerHTML: unknown }).innerHTML = html;
}

export function unnumberedDocument(document: DocumentLike): DocumentLike {
  return active !== null ? active.unnumbered(document) : document;
}

export function adoptTemplateNodes(
  creations: Creations,
  id: string,
  roots: readonly TemplateNode[],
  namespace: 'html' | 'svg',
): Node | null {
  return active !== null ? active.adoptTemplate(creations, id, roots, namespace) : null;
}

export function noteTemplateNodes(creations: Creations, id: string, clone: Node, count: number): void {
  active?.noteTemplate?.(creations, id, clone, count);
}

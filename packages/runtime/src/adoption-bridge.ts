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
 * Resource attributes (`src`, `srcset`, `sizes`, `poster`, `data`) left intact on adopted media
 * elements during `adoptRoot` so matching SSR values never trigger a remove + reload flicker.
 */
let preservedAttributes: Map<Element, Set<string>> | null = null;

export function installAdoptionTemplateRuntime(runtime: AdoptionTemplateRuntime): void {
  active = active === null ? runtime : { ...active, ...runtime };
}

export function setPreservedAdoptedAttributes(
  map: Map<Element, Set<string>> | null,
): Map<Element, Set<string>> | null {
  const previous = preservedAttributes;
  preservedAttributes = map;
  return previous;
}

export function preserveAdoptedAttribute(element: Element, name: string): void {
  if (preservedAttributes === null) return;
  const key = name.toLowerCase();
  let names = preservedAttributes.get(element);
  if (names === undefined) {
    names = new Set();
    preservedAttributes.set(element, names);
  }
  names.add(key);
}

export function consumeAdoptedAttribute(element: Element, name: string): void {
  if (preservedAttributes === null) return;
  const names = preservedAttributes.get(element);
  if (names === undefined) return;
  names.delete(name.toLowerCase());
  if (names.size === 0) preservedAttributes.delete(element);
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

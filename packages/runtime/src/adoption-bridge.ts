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
  noteTemplate(creations: Creations, id: string, clone: Node, count: number): void;
}

let active: AdoptionTemplateRuntime | null = null;

export function installAdoptionTemplateRuntime(runtime: AdoptionTemplateRuntime): void {
  active = runtime;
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
  active?.noteTemplate(creations, id, clone, count);
}

/**
 * Server-side creation numbering helpers (`serverCreations`, `noteTemplate`).
 * Kept separate from `adoption.ts` so browser hydration bundles never ship server-only helpers.
 */
import { installAdoptionTemplateRuntime } from './adoption-bridge';
import { adoptTemplate, numbering, unnumbered, type Creations } from './adoption';

/** Server: number a template's clone, root by root when it is a fragment. */
export function noteTemplate(creations: Creations, id: string, clone: Node, roots: number): void {
  if (roots === 1) {
    creations.note!(clone, id);
    return;
  }
  let index = 0;
  for (let child = clone.firstChild; child !== null; child = child.nextSibling) creations.note!(child, `${id}.${index++}`);
}

/** Numbers that only count, and remember each node's number for the server's HTML. */
export function serverCreations(ids: WeakMap<object, string>): Creations {
  installAdoptionTemplateRuntime({ unnumbered, adoptTemplate, noteTemplate });
  return {
    ...numbering(),
    cloned: false,
    note: (node, id) => { ids.set(node, id); },
  };
}

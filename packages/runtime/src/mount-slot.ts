/** One-call helpers for static browser child slots and stateless stored templates. */
import { cleanupSites } from './cleanup';
import { cloneTemplate, type TemplateCache } from './markup';
import { childSlot, type RenderOwner, type RenderProgram } from './render-value';

const noop = () => {};

/**
 * Mount a static child slot (e.g. `<Header />` or `<Icon name="arrow" />`) once and register its
 * disposal on `owner.id` before `slot.write(value)`, so partial mount failures still dispose cleanly.
 */
export function mountSlot(text: Text, value: unknown, owner: RenderOwner, indexed = false): void {
  const slot = childSlot(null, text, value, owner, indexed);
  if (slot !== null) {
    cleanupSites(owner.id, () => {
      slot.dispose();
    });
    slot.write(value);
  }
}

/** A stateless single-root browser RenderProgram that only clones its cached template. */
export function staticProgram(template: TemplateCache, namespace?: 'html' | 'svg'): RenderProgram {
  return {
    mount(_values, owner) {
      return { nodes: [cloneTemplate(template, namespace ?? owner.namespace)], update: noop, dispose: noop };
    },
  };
}

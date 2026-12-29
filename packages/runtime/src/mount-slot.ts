/** One-call helpers for static browser child slots, templates, and conditional branches. */
import { cleanupSites } from './cleanup';
import type { CondBranchFactory } from './cond';
import { getActiveEnvironment } from './kernel';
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
    bounded: true,
    mount(_values, owner) {
      return { nodes: [cloneTemplate(template, namespace ?? owner.namespace)], update: noop, dispose: noop };
    },
  };
}

/** A zero-site single-root conditional branch factory (`core/emit/sites.ts`). */
export function staticBranch(template: TemplateCache, namespace?: 'html' | 'svg'): CondBranchFactory {
  return () => ({ nodes: [cloneTemplate(template, namespace)], update: noop });
}

/** A single static child-slot conditional branch (e.g. `{cond ? <A /> : <B />}`). */
export function slotBranch(
  id: string,
  batch: RenderOwner['batch'],
  entity: RenderOwner['entity'],
  namespace: RenderOwner['namespace'],
  read: () => unknown,
  indexed = false,
): CondBranchFactory {
  return () => {
    const doc = getActiveEnvironment().document;
    const text = doc.createTextNode('');
    const fragment = doc.createDocumentFragment();
    fragment.appendChild(text);
    const value = read();
    const slot = childSlot(null, text, value, { id, batch, entity, namespace }, indexed);
    slot?.write(value);
    return {
      nodes: [fragment],
      update: noop,
      dispose: slot === null ? undefined : () => slot.dispose(),
    };
  };
}

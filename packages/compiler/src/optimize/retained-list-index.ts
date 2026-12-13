/** Optimize private row lookup without making assumptions about authored calls. */
import type { ModulePlan, Site } from '../core/plan';
import { is } from 'yuku/utils';
import type { Node } from 'yuku';
import { hasDynamicScope } from './closed-lists';
import type { Optimization } from '.';

function indexedSites(sites: readonly Site[]): readonly Site[] {
  let changed = false;
  const next = sites.map((site): Site => {
    if (site.kind === 'text' && !site.primitive && site.listStrategy === undefined) {
      changed = true;
      return { ...site, listStrategy: 'retained-index' };
    }
    if (site.kind !== 'conditional') {
      return site;
    }

    const branches = site.branches.map((branch) => {
      const nested = indexedSites(branch.sites);
      if (nested === branch.sites) {
        return branch;
      }
      changed = true;
      return { ...branch, sites: nested };
    });
    return branches.some((branch, index) => branch !== site.branches[index])
      ? { ...site, branches }
      : site;
  });
  return changed ? next : sites;
}

/** A row can use its element as both boundaries. Keep the component's
 * normal instance, subscriptions, child components and disposal. */
function elementCalls(plan: ModulePlan): Set<Node> {
  const result = new Set<Node>();
  const module = plan.module.module;
  if (plan.calls.length === 0 || plan.sourceFlow !== undefined || hasDynamicScope(module)) return result;
  const declarations = new Set<Node>();
  for (const [fn, component] of plan.components) {
    if (!is.FunctionDeclaration(fn) || !fn.id) continue;
    const { roots, nodes } = component.template;
    if (roots.length === 1 && nodes[roots[0]!]!.kind === 'element') declarations.add(fn.id);
  }
  for (const call of plan.calls) {
    const tag = call.openingElement.name;
    if (!is.JSXIdentifier(tag) || !plan.componentReferences.has(tag)) continue;
    const binding = module.bindingOf(tag);
    if (!binding || binding.declarations.length !== 1 || !declarations.has(binding.declarations[0]!)) continue;
    if (!binding.references.some(ref => ref.isWrite)) result.add(call);
  }
  return result;
}

export const retainedListIndex: Optimization = {
  name: 'retained-list-index',
  match(general: ModulePlan): ModulePlan | null {
    // Any non-primitive child can receive an array. Its runtime rows have
    // immutable renderer-owned identities, so indexing them does not need a
    // method, callback or tag-name proof. Values and effects still run normally.
    let changed = false;
    const components = new Map(general.components);
    for (const [fn, component] of general.components) {
      const sites = indexedSites(component.sites);
      if (sites === component.sites) {
        continue;
      }
      changed = true;
      components.set(fn, { ...component, sites });
    }
    const values = general.values.map((value) => {
      const sites = indexedSites(value.sites);
      if (sites === value.sites) {
        return value;
      }
      changed = true;
      return { ...value, sites };
    });
    return changed ? { ...general, components, values, elementCalls: elementCalls(general) } : null;
  },
};

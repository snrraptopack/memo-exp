/** Optimize private row lookup without making assumptions about authored calls. */
import type { ModulePlan, Site } from '../core/plan';
import type { BoundedCallShape } from '../core/plan/model';
import { is } from 'yuku/utils';
import type { Node } from 'yuku';
import { findAll } from '../core/syntax';
import { destructuredProps, type ComponentCall } from '../features/components/plan';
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

/** An element supplies both boundaries. A conditional at the only root
 * replaces its placeholder with two stable anchors and owns their disposal.
 * An arbitrary fragment or value placeholder gives no such guarantee. */
function boundedCalls(plan: ModulePlan) {
  const result = new Map<Node, BoundedCallShape>();
  const module = plan.module.module;
  if (plan.calls.length === 0 || plan.sourceFlow !== undefined || hasDynamicScope(module)) return result;
  const declarations = new Map<Node, readonly string[] | null>();
  for (const [fn, component] of plan.components) {
    if (!is.FunctionDeclaration(fn) || !fn.id) continue;
    const { roots, nodes } = component.template;
    if (roots.length !== 1) continue;
    const root = roots[0]!;
    if (nodes[root]!.kind !== 'element'
      && !component.sites.some(site => site.kind === 'conditional' && site.node === root)) continue;
    const fields = fn.params.length === 1 ? destructuredProps(fn.params[0]!) : null;
    // A whole props object, or arguments[0], makes its identity observable.
    const onlyFields = fields !== null && !findAll(fn.body!, 'Identifier').some(node => node.name === 'arguments');
    declarations.set(fn.id, onlyFields ? fields.map(field => field.key) : null);
  }
  for (const call of plan.calls) {
    const tag = call.openingElement.name;
    if (!is.JSXIdentifier(tag) || !plan.componentReferences.has(tag)) continue;
    const binding = module.bindingOf(tag);
    if (!binding || binding.declarations.length !== 1 || binding.references.some(ref => ref.isWrite)) continue;
    const fields = declarations.get(binding.declarations[0]!);
    if (fields === undefined) continue;
    result.set(call, callShape(call, fields));
  }
  return result;
}

/** Evaluate the key first only if the author did. For a named parameter
 * insist on an own data property. A missing field can run an inherited
 * getter that observes the whole props object as its receiver. */
function callShape(call: ComponentCall, fields: readonly string[] | null): BoundedCallShape {
  const attributes = call.openingElement.attributes;
  const first = attributes[0];
  if (!first || !is.JSXAttribute(first) || !is.JSXIdentifier(first.name) || first.name.name !== 'key') {
    return 'bounded';
  }
  const names = new Set<string>();
  for (const attribute of attributes.slice(1)) {
    if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return 'bounded';
    const name = attribute.name.name;
    if (name === 'key' || name === 'suspend' || name === '__proto__') return 'bounded';
    names.add(name);
  }
  return fields !== null && fields.every(name => names.has(name)) ? 'fields' : 'keyed';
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
    return changed ? { ...general, components, values, boundedCalls: boundedCalls(general) } : null;
  },
};

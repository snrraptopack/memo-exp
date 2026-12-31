/**
 * Component values of which nobody shows a change made from outside (`wiki/compiler/optimize.md`).
 *
 * Each object that a component's body declares is a mutation root: an edit made elsewhere, through another name or by a
 * package, finds the component there and updates it. That is needed only where something is computed from the object
 * again: markup, a derived value, a statement or an effect. A 3D scene that an effect draws, a map in a handler or a
 * table of open timers has none of these. Without a root it is not indexed, and nothing compares what a package does to
 * it (`runtime/src/mutation.ts`, `unseen`).
 *
 * A value that only a callback reads (`publishedRoots`) is published under a key, and the runtime sees whether anything
 * that is computed again ever reads that key. Until then, its root counts as unread there.
 *
 * Its edits by the component's own code stay as they are, since the object may be reached through a root of another
 * value too (`world.children` shows what `box` is).
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../core/graph';
import type { ComponentPlan, ModulePlan } from '../core/plan';
import { derivedFrom } from '../core/plan/derived-from';
import { unwrap } from '../core/plan/jsx';
import type { Module } from '../core/syntax';
import { hasDynamicScope } from './closed-lists';
import { imperativeFunctions } from './inert-locals';
import { sourceCarriedBindings } from './primitive-values';
import type { Optimization } from '.';

/** What the component computes again when one of these changes. */
function consumed(component: ComponentPlan, plan: ModulePlan): Set<BindingNode> {
  const read = new Set<BindingNode>([...component.siteInputs.values()].flat());
  const add = (bindings: Iterable<BindingNode>) => {
    for (const binding of bindings) read.add(binding);
  };
  for (const group of plan.effects.groups) {
    if (group.owner === component.fn) add(group.reads.map((entry) => entry.binding));
  }
  for (const watched of component.watched ?? []) add(watched.inputs);
  add(derivedFrom(component.memos));
  return read;
}

/** The outermost function around `node` inside the component, or null where the component's body itself holds it. */
function functionAround(module: Module, node: Node, component: Node): Node | null {
  let outermost: Node | null = null;
  for (const ancestor of module.ancestors(node)) {
    if (ancestor === component) break;
    if (is.Function(ancestor)) outermost = ancestor;
  }
  return outermost;
}

export const unreadRoots: Optimization = {
  name: 'unread-roots',
  match(general: ModulePlan, _graph: SemanticGraph): ModulePlan | null {
    const module = general.module.module;
    if (hasDynamicScope(module)) return null;

    // Code that runs for what it does. Any other function may be called for what it gives: by markup, a child or a package.
    const later = new Set(imperativeFunctions(module, general));
    for (const { kind, call } of general.effects.calls) {
      const callback = call.arguments[0];
      if (kind === '$effect' && callback !== undefined) later.add(unwrap(callback));
    }
    const carried = sourceCarriedBindings(general);
    const components = new Map(general.components);
    let changed = false;
    for (const [fn, component] of general.components) {
      if (component.mutationRoots.length === 0 || component.sources !== undefined) continue;
      const read = consumed(component, general);
      const tracked = new Set<Node>(component.trackedReads.map((entry) => entry.node));
      const published = new Set(component.trackedReads.map((entry) => entry.binding));
      const publishedRoots = new Set<BindingNode>();
      const kept = component.mutationRoots.filter((node) => {
        const shown = read.has(node) || carried.has(node.binding) || node.binding.references.some((reference) => {
          if (reference.inTypePosition || tracked.has(reference.node)) return false;
          const around = functionAround(module, reference.node, fn);
          return around !== null && !later.has(around);
        });
        if (!shown && published.has(node)) publishedRoots.add(node);
        return shown || published.has(node);
      });
      if (kept.length < component.mutationRoots.length || publishedRoots.size > 0) {
        components.set(fn, { ...component, mutationRoots: kept, publishedRoots });
        changed = true;
      }
    }
    return changed ? { ...general, components } : null;
  },
};

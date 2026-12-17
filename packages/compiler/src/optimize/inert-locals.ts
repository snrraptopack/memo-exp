/**
 * Component-local bindings that no reactive consumer can observe (`wiki/compiler/optimize.md`).
 *
 * Two kinds of component-local bindings need no version counter, mutation root, tracked read,
 * or write wrapper:
 *
 * 1. Imperative-only `let` bindings (handles, timers, DOM refs such as `let audio;` or
 *    `let dialog;`) that are only ever read inside event handlers, `$cleanup` callbacks, or
 *    private imperative helpers, and cannot alias another reactive root through a mutation.
 * 2. Immutable static `const` literals (`const venues = ['Accra', ...]`, primitive records, or
 *    arrays of primitive records) whose reference never escapes and is never mutated.
 */
import type { Binding, Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../core/graph';
import type { ComponentPlan, ModulePlan, Site } from '../core/plan';
import { unwrap } from '../core/plan/jsx';
import { isImmutableStaticData } from '../core/plan/static-data';
import { alwaysPrimitive } from '../core/plan/template';
import { isWrittenGlobal } from '../core/resolve';
import { findAll, type Module } from '../core/syntax';
import { hasDynamicScope } from './closed-lists';
import { methodFact } from './method-facts';
import type { Optimization } from '.';

function eventValues(plan: ModulePlan): ReadonlySet<Node> {
  const values = new Set<Node>();
  const visit = (sites: readonly Site[]): void => {
    for (const site of sites) {
      if (site.kind === 'event') values.add(unwrap(site.expression));
      if (site.kind === 'conditional') for (const branch of site.branches) visit(branch.sites);
    }
  };
  for (const component of plan.components.values()) visit(component.sites);
  for (const value of plan.values) visit(value.sites);
  return values;
}

function cleanupCallbacks(plan: ModulePlan): ReadonlySet<Node> {
  const callbacks = new Set<Node>();
  for (const effect of plan.effects.calls) {
    if (effect.kind !== '$cleanup') continue;
    const arg = effect.call.arguments[0];
    if (arg !== undefined) callbacks.add(unwrap(arg));
  }
  return callbacks;
}

/** A callback a known method runs synchronously before returning. */
function runsSynchronously(module: Module, fn: Node): boolean {
  const parent = module.parentOf(fn);
  if (!is.CallExpression(parent) || !parent.arguments.includes(fn as never)) return false;
  const callee = parent.callee;
  return is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.property)
    && methodFact(callee.property.name) !== undefined;
}

function insideImperative(module: Module, node: Node, fns: ReadonlySet<Node>): boolean {
  for (const ancestor of module.ancestors(node)) {
    if (!is.Function(ancestor)) continue;
    if (fns.has(ancestor)) return true;
    if (!runsSynchronously(module, ancestor)) return false;
  }
  return false;
}

/** Functions that only ever run as intrinsic event listeners, `$cleanup` callbacks, or their private helpers. */
function imperativeFunctions(module: Module, plan: ModulePlan): ReadonlySet<Node> {
  const roots = new Set<Node>([...eventValues(plan), ...cleanupCallbacks(plan)]);
  const fns = new Set<Node>();
  for (const value of roots) {
    if (is.Function(value)) fns.add(value);
  }

  // Fixed-point: include local non-reassigned functions whose every reference is a root listener/cleanup
  // or a bare call inside an already-proven imperative function.
  let grew = true;
  while (grew) {
    grew = false;
    for (const binding of module.bindings) {
      if (binding.declarations.length !== 1) continue;
      const decl = binding.declarations[0]!;
      const declParent = module.parentOf(decl);
      let fn: Node | null = null;
      if (is.FunctionDeclaration(declParent) && declParent.id === decl) {
        fn = declParent;
      } else if (is.VariableDeclarator(declParent) && declParent.id === decl && declParent.init !== null) {
        const init = unwrap(declParent.init);
        if (is.Function(init)) fn = init;
      }
      if (fn === null || fns.has(fn) || plan.components.has(fn)) continue;
      const onlyImperative = binding.references.every((reference) => {
        if (reference.node === decl || reference.inTypePosition) return true;
        if (reference.isWrite) return false;
        if (roots.has(reference.node)) return true;
        let child: Node = reference.node;
        let parent = module.parentOf(child);
        while (is.ParenthesizedExpression(parent)) {
          child = parent;
          parent = module.parentOf(child);
        }
        return is.CallExpression(parent) && parent.callee === child && insideImperative(module, parent, fns);
      });
      if (onlyImperative) {
        fns.add(fn);
        grew = true;
      }
    }
  }
  return fns;
}

const TIMER_GLOBALS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);

/** Whether an initializer/assigned RHS cannot alias an existing reactive non-primitive object. */
function isUnaliasedRhs(expr: Expression, module: Module, reactiveBindings: ReadonlySet<Binding>, graph: SemanticGraph): boolean {
  const value = unwrap(expr);
  if (alwaysPrimitive(value)) return true;
  if (is.Identifier(value) && value.name === 'undefined' && module.referenceOf(value)?.binding == null) return true;
  if (is.CallExpression(value) || is.NewExpression(value)) {
    // Only safe when the callee is an uncompiled external/plain import or global constructor/call
    // (cannot return a compiled reactive store) and receives no reactive bindings as arguments.
    const callee = unwrap(value.callee);
    if (!is.Identifier(callee)) return false;
    const calleeRef = module.referenceOf(callee);
    if (calleeRef?.binding != null) {
      // Allow imports whose target module is outside the compiled graph (external or `plain` modules).
      const decl = calleeRef.binding.declarations[0];
      const spec = decl === undefined ? null : module.parentOf(decl);
      const imp = spec === null ? null : module.parentOf(spec);
      if (!is.ImportDeclaration(imp) || typeof imp.source.value !== 'string') return false;
      const specifier = imp.source.value;
      const resolved = module.imports.find((entry) => entry.specifier === specifier);
      if (resolved === undefined || resolved.resolvedFile !== null) return false;
      // Avoid `@auwla/*` reactive helpers that may return reactive containers.
      if (resolved.specifier.startsWith('@auwla/')) return false;
    } else if (isWrittenGlobal(graph.resolved.globals, callee.name)) {
      return false;
    } else if (is.CallExpression(value) && TIMER_GLOBALS.has(callee.name)) {
      // Timer registration calls always return a primitive handle, even when their callback captures state.
      return true;
    }
    for (const arg of value.arguments) {
      if (is.SpreadElement(arg)) return false;
      for (const id of findAll(arg, 'Identifier')) {
        const ref = module.referenceOf(id);
        if (ref?.binding != null && reactiveBindings.has(ref.binding)) return false;
      }
    }
    return true;
  }
  return false;
}

function isImperativeOnly(
  node: BindingNode,
  component: ComponentPlan,
  imperativeFns: ReadonlySet<Node>,
  refNodes: ReadonlySet<Node>,
  refAssignments: ReadonlySet<Node>,
  reactiveBindings: ReadonlySet<Binding>,
  module: Module,
  graph: SemanticGraph,
): boolean {
  const { binding } = node;
  if (node.kind !== 'State' || binding.file !== module || binding.declarations.length !== 1) return false;
  if (component.deferred.size > 0) return false;
  if (component.watched?.some((w) => w.inputs.includes(node))) return false;
  if (component.takeovers.includes(node)) return false;
  if (component.memos.some((g) => g.inputs.includes(node) || g.computations.some((m) => m.targets.includes(node)))) return false;
  if (component.writes.some((w) => w.targets.length > 1 && w.targets.includes(node))) return false;
  if (component.replayWrites.some((w) => w.targets.includes(node))) return false;
  if (component.replayMutations.some((m) => m.targets.some((t) => t.binding === node))) return false;

  const decl = binding.declarations[0]!;
  const declarator = module.parentOf(decl);
  if (!is.VariableDeclarator(declarator) || declarator.id !== decl) return false;

  // A DOM ref binding written solely by `ref={node}` never aliases a reactive JS state object,
  // even when imperative handlers write DOM properties (`dialog.scrollTop = 0`) or call DOM APIs.
  const ownWrites = component.writes.filter((w) => w.targets.includes(node));
  const domRefOnly = declarator.init === null && ownWrites.length > 0 && ownWrites.every((w) => refAssignments.has(w.operation));

  // Never drop a non-DOM-ref binding that has a property-store mutation (`x.prop = y`), since `x`
  // could alias another reactive root whose observers rely on `mutationTarget(x)`.
  const targetingMutations = component.mutations.filter((m) => m.targets.some((t) => t.binding === node));
  if (!domRefOnly && targetingMutations.some((m) => m.kind === 'store')) return false;

  // Every non-declaration, non-type, non-ref reference must lie inside an imperative function.
  for (const reference of binding.references) {
    if (reference.node === decl || reference.inTypePosition) continue;
    if (refNodes.has(reference.node)) continue;
    if (!insideImperative(module, reference.node, imperativeFns)) return false;
  }

  // If `node` has a call mutation (e.g. `audio?.stop()` or `clearTimeout(timer)`), verify that
  // its value cannot alias another reactive object in the module.
  if (!domRefOnly && targetingMutations.length > 0) {
    if (declarator.init !== null && !isUnaliasedRhs(declarator.init, module, reactiveBindings, graph)) return false;
    for (const write of ownWrites) {
      if (refAssignments.has(write.operation)) continue;
      if (!is.AssignmentExpression(write.operation) || write.operation.operator !== '=') return false;
      if (!isUnaliasedRhs(write.operation.right, module, reactiveBindings, graph)) return false;
    }
  }

  return true;
}

export const inertLocals: Optimization = {
  name: 'inert-locals',
  match(general: ModulePlan, graph: SemanticGraph): ModulePlan | null {
    const module = general.module.module;
    if (general.sourceFlow !== undefined || hasDynamicScope(module)) return null;

    const imperativeFns = imperativeFunctions(module, general);
    const refNodes = new Set<Node>(general.refs.map((ref) => ref.expression));
    const refAssignments = new Set<Node>(general.refs.map((ref) => ref.assignment));
    const reactiveBindings = new Set<Binding>();
    for (const component of general.components.values()) {
      for (const node of component.state) reactiveBindings.add(node.binding);
    }
    for (const owner of general.sharedOwners) {
      for (const node of owner.state) reactiveBindings.add(node.binding);
    }

    let changed = false;
    const components = new Map(general.components);
    for (const [fn, component] of general.components) {
      const inert = new Set<Binding>();
      const staticRoots = new Set<Binding>();
      for (const node of component.state) {
        if (isImperativeOnly(node, component, imperativeFns, refNodes, refAssignments, reactiveBindings, module, graph)) {
          inert.add(node.binding);
          continue;
        }
        // Component-local immutable static data never mutates, so it needs no mutation root,
        // while remaining in `state` / `siteInputs` so downstream `row-lists` can still optimize `.map`.
        if (component.mutationRoots.includes(node) && isImmutableStaticData(node, module, graph)) {
          staticRoots.add(node.binding);
        }
      }
      if (inert.size === 0 && staticRoots.size === 0) continue;
      changed = true;
      const kept = (node: BindingNode) => !inert.has(node.binding);
      const keptRoot = (node: BindingNode) => !inert.has(node.binding) && !staticRoots.has(node.binding);
      const siteInputs = inert.size === 0
        ? component.siteInputs
        : new Map([...component.siteInputs].map(([site, inputs]) => [site, inputs.filter(kept)] as const));
      const writes = inert.size === 0
        ? component.writes
        : component.writes.filter((write) => !write.targets.every((target) => inert.has(target.binding)));
      const mutations = inert.size === 0
        ? component.mutations
        : component.mutations.flatMap((mutation) => {
          if (!mutation.targets.some((target) => inert.has(target.binding.binding))) return [mutation];
          const remaining = mutation.targets.filter((target) => !inert.has(target.binding.binding));
          return remaining.length === 0 ? [] : [{ ...mutation, targets: remaining }];
        });
      components.set(fn, {
        ...component,
        state: inert.size === 0 ? component.state : component.state.filter(kept),
        siteInputs,
        writes,
        mutations,
        trackedReads: inert.size === 0 ? component.trackedReads : component.trackedReads.filter((read) => kept(read.binding)),
        mutationRoots: component.mutationRoots.filter(keptRoot),
        ...(component.keyedComparisons === undefined || inert.size === 0 ? {} : {
          keyedComparisons: new Map([...component.keyedComparisons].filter(([, binding]) => kept(binding))),
        }),
      });
    }

    return changed ? { ...general, components } : null;
  },
};

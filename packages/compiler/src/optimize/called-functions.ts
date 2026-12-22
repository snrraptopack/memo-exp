/**
 * A component's `const run = () => { … }` that is only called (`run()`) or
 * installed as an intrinsic element's listener (`onClick={run}`) is a constant
 * no output can observe beyond its identity: nothing reassigns it, and no
 * reference lets code reach the function object to edit its properties. It
 * needs no version, mutation root, tracked read or site update; the component
 * compiles it as it compiles `onClick={() => { … }}`.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import type { BindingNode } from '../core/graph';
import type { ComponentPlan, ModulePlan } from '../core/plan';
import { unwrap } from '../core/plan/jsx';
import { eventValues } from './handler-reads';
import type { Optimization } from '.';

/** The binding holds one unnamed function literal and only calls or listeners reach it. */
function onlyCalled(node: BindingNode, component: ComponentPlan, events: ReadonlySet<Node>): boolean {
  const { binding } = node;
  const module = binding.file;
  if (node.kind === 'Prop' || node.writes.length > 0 || binding.declarations.length !== 1) return false;

  const name = binding.declarations[0]!;
  const declarator = module.parentOf(name);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') {
    return false;
  }
  // A named function expression can reach itself through its own name.
  const value = unwrap(declarator.init);
  if (!is.ArrowFunctionExpression(value) && !(is.FunctionExpression(value) && value.id === null)) return false;

  if (component.memos.some((group) => group.computations.some((memo) => memo.targets.includes(node)))) return false;

  return binding.references.every((reference) => {
    if (reference.node === name || reference.inTypePosition) return true;
    if (reference.isWrite) return false;
    if (events.has(reference.node)) return true;
    // `run(…)` and `run?.(…)` read only the identity; `new run()` reads its prototype.
    let child: Node = reference.node;
    let parent = module.parentOf(child);
    while (is.ParenthesizedExpression(parent)) {
      child = parent;
      parent = module.parentOf(child);
    }
    return is.CallExpression(parent) && parent.callee === child;
  });
}

export function calledFunctionBindings(plan: ModulePlan): ReadonlySet<Binding> {
  const module = plan.module.module;
  // Dynamic scope can reach any binding by name.
  if (findAll(module.program, 'WithStatement').length > 0
    || findAll(module.program, 'CallExpression').some((call) => {
      const callee = unwrap(call.callee);
      return is.Identifier(callee) && callee.name === 'eval';
    })) {
    return new Set();
  }
  const builders = plan.sourceFlow?.bindingBuilders;
  const events = eventValues(plan);
  const called = new Set<Binding>();
  for (const component of plan.components.values()) {
    for (const node of component.state) {
      if (builders?.has(node)) continue;
      if (onlyCalled(node, component, events)) called.add(node.binding);
    }
  }
  return called;
}

export const calledFunctions: Optimization = {
  name: 'called-functions',
  match(general) {
    const called = calledFunctionBindings(general);
    if (called.size === 0) return null;

    const kept = (node: BindingNode) => !called.has(node.binding);
    const components = new Map(general.components);
    for (const [fn, component] of general.components) {
      if (component.state.every(kept)) continue;
      const siteInputs = new Map([...component.siteInputs].map(([site, inputs]) => [site, inputs.filter(kept)] as const));
      components.set(fn, {
        ...component,
        state: component.state.filter(kept),
        siteInputs,
        trackedReads: component.trackedReads.filter((read) => kept(read.binding)),
        mutationRoots: component.mutationRoots.filter(kept),
        ...(component.keyedComparisons === undefined ? {} : {
          keyedComparisons: new Map([...component.keyedComparisons].filter(([, binding]) => kept(binding))),
        }),
      });
    }
    return { ...general, components };
  },
};

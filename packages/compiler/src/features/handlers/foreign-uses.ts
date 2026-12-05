/**
 * Foreign code a function runs where no planned call shows it (`foreign-values.ts`).
 *
 * `onClick={() => { total += box.value; }}`, where foreign code made `box`: reading the getter
 * runs that code, which may change data it was handed earlier, and nothing reports it. Nor does a
 * call of a foreign function given no program state (`thirdParty.refresh()`), which no edit plan
 * observes. Each such place is planned as an observed call that says it runs foreign code
 * (`observeMutation`'s `foreign`): the data handed to foreign code then counts as changed. A read
 * is observed just before the foreign code runs, and the update that follows reads what it left;
 * a call is observed around itself, an async one until it settles.
 *
 * Every function is searched, a helper as much as a listener, since a helper may be called from
 * anywhere: the observation stands where the foreign code runs, so the names it reads are the
 * ones that code sees. A component's own body (its render) and the module's top level are not:
 * the runtime holds such notifications back while a render runs anyway, and the top level runs
 * once, before anything reads it. A place inside a call another plan observes needs nothing more:
 * that call says so itself (`mutations.ts`).
 */
import type { Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import type { MutationPlan } from '../../core/plan/model';
import { holdsForeignValue, mayBeForeign } from './foreign-values';

/** The plans for the module's functions, grouped by the owner each one stands in (`null`: none). */
export function planForeignUses(
  module: Module,
  components: ReadonlySet<Node>,
  owners: ReadonlySet<Node | null>,
  observed: readonly MutationPlan[],
): ReadonlyMap<Node | null, readonly MutationPlan[]> {
  const calls = observed.filter((plan) => plan.kind === 'call').map((plan) => plan.operation);
  const inObservedCall = (site: Node) => calls.some((call) => call.start <= site.start && site.end <= call.end);
  const sites = new Set<Node>();

  const functions: Node[] = [];
  walk(module.program, {
    enter: (node) => {
      if (is.Function(node) && !components.has(node)) functions.push(node);
    },
  });
  for (const fn of functions) {
    walk(fn, {
      enter: (node, ctx) => {
        // A nested function is searched on its own; a component is never.
        if (node !== fn && is.Function(node)) {
          ctx.skip();
          return;
        }
        const site = siteOf(module, node);
        if (site !== null && !inObservedCall(site)) sites.add(site);
      },
    });
  }

  const grouped = new Map<Node | null, MutationPlan[]>();
  for (const site of sites) {
    let owner: Node | null = null;
    for (const ancestor of module.ancestors(site)) {
      if (owners.has(ancestor)) {
        owner = ancestor;
        break;
      }
    }
    const plans = grouped.get(owner) ?? [];
    plans.push({ operation: site, targets: [], kind: 'call', module });
    grouped.set(owner, plans);
  }
  return grouped;
}

/**
 * The place to observe for `node`, if it runs foreign code: the call it is the callee or the
 * receiver of (`make(state)`, `lib.a.refresh()`), or the read itself (`box` in `box.value`).
 */
function siteOf(module: Module, node: Node): Node | null {
  if (!is.Identifier(node) && !is.MemberExpression(node)) return null;
  if (is.Identifier(node)) {
    const reference = module.referenceOf(node);
    if (reference === undefined || reference === null || reference.inTypePosition || reference.isWrite) return null;
    // A global is foreign by its name alone; a program name by what it holds.
    if (reference.binding !== null ? !holdsForeignValue(reference.binding) : !mayBeForeign(module, node)) return null;
  } else {
    // `window.makeBox`: the global object's own member. Its root identifier is a host global.
    const parent = module.parentOf(node);
    if (parent !== null && is.MemberExpression(parent) && parent.object === node) return null;
    // A global being written (`window[key] = 10`, `window.count++`, `delete window.x`) runs nothing.
    if (parent !== null && ((is.AssignmentExpression(parent) && parent.left === node) || is.UpdateExpression(parent)
      || (is.UnaryExpression(parent) && parent.operator === 'delete'))) return null;
    if (!is.Identifier(node.object) || module.referenceOf(node.object)?.binding !== null || !mayBeForeign(module, node)) return null;
  }

  // Up the receiver chain to the call it ends in, if any.
  let current: Node = node;
  let parent = module.parentOf(current);
  while (parent !== null && is.MemberExpression(parent) && parent.object === current) {
    current = parent;
    parent = module.parentOf(current);
  }
  if (parent !== null && (is.CallExpression(parent) || is.NewExpression(parent)) && parent.callee === current) return parent;
  return node;
}

/**
 * Foreign code a listener runs without a call the compiler sees (`foreign-values.ts`).
 *
 * `onClick={() => { total += box.value; }}`, where foreign code made `box`: reading the getter
 * runs that code, which may change state it was handed (`state`), and nothing reports it. A
 * call given `box` is observed (`mutations.ts`), but a read, a conversion (`'a' + box`) or an
 * iteration is no call. Nor is the call of a program function that reads such a getter inside.
 *
 * So inside a listener, each read of a foreign name, or of a program function that uses foreign
 * code, is planned as a call: an observation of the foreign names and their partners, which
 * notifies them whatever its snapshot says (`observeMutation`'s hidden reads). It runs just
 * before the foreign code does, and the listener commits as it returns, so the update reads
 * what that code left. A read in a render is not planned: a render's getter changing state is
 * the render's own edit, and notifying from a render would wake it again.
 */
import type { Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import type { MutationPlan } from '../../core/plan/model';
import { onlyAnEventListener } from './compiled-calls';
import { foreignNamesIn, holdsForeignValue, notifiable, usesForeignCode } from './foreign-values';

/**
 * The plans for foreign code the listeners in `scope` run: a component function, a shared owner,
 * or `null` for the module's top level. Listeners inside `inner` (nested components, other
 * owners) are theirs. A read inside a call `existing` already observes needs no plan of its own:
 * that call reads and notifies the foreign names it contains (`mutations.ts`).
 */
export function planForeignUses(
  module: Module,
  scope: Node | null,
  inner: readonly Node[],
  existing: readonly MutationPlan[],
): readonly MutationPlan[] {
  const plans: MutationPlan[] = [];
  const root = scope ?? module.program;
  const calls = existing.filter((plan) => plan.kind === 'call').map((plan) => plan.operation);
  const observed = (site: Node) => calls.some((call) => call.start <= site.start && site.end <= call.end);
  const planned = new Set<Node>();
  walk(root, {
    enter: (node, ctx) => {
      if (node !== root && inner.includes(node)) {
        ctx.skip();
        return;
      }
      if (!is.Function(node) || !onlyAnEventListener(module, node)) return;
      for (const site of foreignSites(module, node)) {
        if (planned.has(site) || observed(site)) continue;
        planned.add(site);
        plans.push({ operation: site, targets: [], kind: 'call', module });
      }
      // Its nested functions are part of it, and were searched with it.
      ctx.skip();
    },
  });
  return plans;
}

/** The names in a listener that run foreign code when read: foreign values, and functions using it. */
function foreignSites(module: Module, listener: Node): Node[] {
  const sites: Node[] = [];
  walk(listener, {
    enter: (node) => {
      if (!is.Identifier(node)) return;
      const reference = module.referenceOf(node);
      if (reference === undefined || reference === null || reference.inTypePosition || reference.isWrite) return;
      const binding = reference.binding;
      if (binding === null) return;
      // Only where the observation can tell a reader something (`notifiable`).
      const foreign = holdsForeignValue(binding) ? notifiable(binding) : callsForeignCode(module, node);
      if (foreign) sites.push(node);
    },
  });
  return sites;
}

/**
 * `read` in `read()`, where `read` is a program function whose code uses foreign code, and some
 * foreign name it uses can tell a reader something.
 */
function callsForeignCode(module: Module, name: Node): boolean {
  const parent = module.parentOf(name);
  if (parent === null || !is.CallExpression(parent) || parent.callee !== name) return false;
  return usesForeignCode(module, name) && foreignNamesIn(module, name).some(notifiable);
}

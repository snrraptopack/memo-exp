/**
 * Stale checks in a dev server's browser build (`wiki/compiler/stale.md`).
 *
 * Each component registers its plain derived values with the runtime (`runtime/src/stale.ts`):
 * how to read one, and its initializer to compute it again, rewritten as its replay is. The
 * runtime computes them again after updates and reports a value that no longer matches: an edit
 * the compiler could not see left it out of date.
 *
 * Computing again must be safe and must agree with the value whenever nothing went wrong. So only
 * a value that is computed from its initializer alone is registered, and not one that is
 * changed or edited after it is made, written by its initializer's side effects, or read from a
 * ref (the page changes a ref's measurements without telling anyone).
 */
import { b, type Binding, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { certainlyForeign } from '../../core/plan/foreign-reads';
import type { ComponentPlan, MemoGroupPlan, MemoPlan } from '../../core/plan/model';
import { madeByLibrary } from '../../core/plan/made-by-library';
import { copy } from '../../core/emit/copy';
import { expression, statement, stringLiteral } from '../../core/emit/quote';

/**
 * `_MD.watchStale(_entity, "./App.tsx#App", [{ name, inputs, read, compute }, …])`, or null when
 * the component has no value to check.
 */
export function emitStaleChecks(
  plan: ComponentPlan,
  replacements: ReadonlyMap<Node, Node>,
  runtime: string,
  entity: string,
  component: string,
): Statement | null {
  const checks = plan.memos.flatMap((group) => group.computations.filter((memo) => checkable(plan, group, memo)));
  if (checks.length === 0) {
    return null;
  }
  const entries = checks.map((memo) => {
    const name = memo.targets[0]!.binding.name;
    const inputs = [...new Set(memo.inputs.map((input) => input.binding.name))];
    return expression('({ name: $$name, inputs: $$inputs, read: () => $$binding, compute: () => ($$value) })', {
      name: stringLiteral(name),
      inputs: b.ArrayExpression({ elements: inputs.map(stringLiteral) }),
      binding: name,
      value: copy(memo.declarator.init!, replacements),
    });
  });
  return statement('$$runtime.watchStale($$entity, $$component, $$checks);', {
    runtime, entity, component: stringLiteral(component), checks: b.ArrayExpression({ elements: entries }),
  });
}

/**
 * `_MD.watchMade(_entity, "./App.tsx#App", [{ name, inputs, read }, …])`: the names that hold an object of a library, made from
 * data of the program's, so that the runtime can say when one is made again and again (`runtime/src/remade.ts`). Null when the
 * component has none.
 */
export function emitMadeObjects(plan: ComponentPlan, runtime: string, entity: string, component: string): Statement | null {
  const made = plan.memos.flatMap((group) => group.computations).flatMap((memo) => {
    const target = memo.targets[0]!;
    // Only one declared in the component's own body can be named where this stands.
    if (memo.nested || memo.targets.length !== 1 || !madeByLibrary(target)
      || target.binding.file.parentOf(memo.declaration) !== plan.fn.body || plan.deferred.has(memo.declaration)) return [];
    // Neither the library's class nor an edit of another of its objects makes this one again.
    const inputs = [...new Set(memo.inputs.filter((input) => !madeByLibrary(input) && !isLibrarys(input.binding)).map((input) => input.binding.name))];
    if (inputs.length === 0) return [];
    return [expression('({ name: $$name, inputs: $$inputs, read: () => $$binding })', {
      name: stringLiteral(target.binding.name),
      inputs: b.ArrayExpression({ elements: inputs.map(stringLiteral) }),
      binding: target.binding.name,
    })];
  });
  return made.length === 0 ? null : statement('$$runtime.watchMade($$entity, $$component, $$made);', {
    runtime, entity, component: stringLiteral(component), made: b.ArrayExpression({ elements: made }),
  });
}

/** `Mesh` or `THREE`, imported from a library. */
function isLibrarys(binding: Binding): boolean {
  const reference = binding.references.find((one) => !one.inTypePosition);
  return reference !== undefined && certainlyForeign(reference.file, reference.node);
}

function checkable(plan: ComponentPlan, group: MemoGroupPlan, memo: MemoPlan): boolean {
  if (memo.nested || memo.targets.length !== 1 || !is.Identifier(memo.declarator.id) || memo.declarator.init === null) {
    return false;
  }
  const target = memo.targets[0]!;
  // Built by later statements too, or sharing a step with another value: the initializer alone
  // does not give its value.
  if (target.kind !== 'Derived' || group.steps.length !== 1 || memo.builders.length > 0 || memo.possibleBuilders.size > 0) {
    return false;
  }
  // Reassigned or edited after it is made: it holds what that left, by design.
  if (target.writes.length > 0 || target.takeovers.length > 0 || plan.takeovers.includes(target)) {
    return false;
  }
  if (memo.inputs.some((input) => input.kind === 'Ref')) {
    return false;
  }
  const module = target.binding.file;
  // Declared in the component's own body, so the registration after it can name it, and run as
  // setup, not only once control reaches it after an early return.
  if (module.parentOf(memo.declaration) !== plan.fn.body || plan.deferred.has(memo.declaration)) {
    return false;
  }
  const init = memo.declarator.init;
  // Computing again would repeat a write (`count++`, `seen.push(name)`).
  const writes = [...plan.replayWrites, ...plan.replayMutations.filter((mutation) => mutation.method?.kind !== 'read')];
  if (writes.some(({ operation }) => operation.start >= init.start && operation.end <= init.end)) {
    return false;
  }
  // A field that reads nothing is computed once (`{ id: nextId++ }`), and computing it again
  // could do what it did a second time.
  if (memo.fields?.some((field) => field.inputs.length === 0 && !field.unseen && !inert(field.value)) === true) {
    return false;
  }
  return true;
}

/** A value that does nothing when computed: a name, a literal, a function. */
function inert(node: Node): boolean {
  return is.Identifier(node) || is.Literal(node) || is.Function(node);
}

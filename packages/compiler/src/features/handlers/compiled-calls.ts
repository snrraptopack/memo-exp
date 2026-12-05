/**
 * Self-reporting calls (`wiki3/plan.md`, step 1).
 *
 * Compiled code reports every edit it makes to a value it did not allocate: a store, a
 * `delete` or a known edit goes through a runtime barrier, and a foreign call it makes is
 * observed where it makes it. That includes edits through a function's own parameters
 * (`reportsThroughParameters`). So the call of such a function needs no snapshot of what it
 * receives: its edits have already been reported to the data's roots, and the caller only
 * has to learn whether one of them reached its own reads (`runtime/src/mutation.ts`,
 * `observeCompiled`).
 *
 * Before, the callee reported nothing done through its parameters, and every caller
 * snapshotted everything the call could reach: the whole state, for an ordinary helper
 * such as `visibleTickets(state)`.
 */
import type { Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import type { MutationPlan } from '../../core/plan/model';
import { containsJsx } from '../../core/plan/template';
import { ownFunctionOf } from '../../optimize/effects';
import { holdsPackageValue } from './package-values';

type Call = Extract<Node, { type: 'CallExpression' }>;

/**
 * Whether a function's code reports the edits it makes through its parameters: true for
 * every function except one only ever given to the browser as an event listener, whose
 * parameter is the event (`onClick={(event) => …}`, or a name only used that way).
 */
export function reportsThroughParameters(module: Module, fn: Node): boolean {
  if (!is.Function(fn)) return false;
  return !onlyAnEventListener(module, fn);
}

/** `onClick={fn}`, `onInput={(event) => …}`: a JSX event attribute's value. */
function isListenerValue(module: Module, node: Node): boolean {
  const container = module.parentOf(node);
  if (container === null || !is.JSXExpressionContainer(container)) return false;

  const attribute = module.parentOf(container);
  return attribute !== null && is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name)
    && /^on[A-Z]/.test(attribute.name.name);
}

function onlyAnEventListener(module: Module, fn: Node): boolean {
  if (isListenerValue(module, fn)) return true;

  // `const handle = (event) => …`, used only as `onClick={handle}`.
  const declarator = module.parentOf(fn);
  if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== fn || !is.Identifier(declarator.id)) {
    return false;
  }

  const binding = module.bindings.find((candidate) => candidate.declarations[0] === declarator.id);
  if (binding === undefined) return false;

  const uses = binding.references.filter((reference) => !reference.inTypePosition);
  return uses.length > 0 && uses.every((reference) => !reference.isWrite && isListenerValue(module, reference.node));
}

/**
 * The callee is a program function the compiler compiled for the browser, so it reports
 * its own edits. Excluded, and observed as before:
 *
 * - `async` functions and generators, whose edits continue after the call returns, where
 *   another task's edits would be blamed on it;
 * - components and functions returning JSX, whose calls the compiler rewrites;
 * - functions reading `arguments` (it aliases the parameters without naming them) or
 *   calling `eval`;
 * - server-only modules, which are compiled as plain code and report nothing.
 */
export function compiledCallee(graph: SemanticGraph, module: Module, call: Call): boolean {
  const own = ownFunctionOf(module, call);
  if (own === null) return false;

  const fn = own.fn;
  if (!is.Function(fn) || fn.async || fn.generator) return false;
  if (graph.resolved.serverOnly(own.module)) return false;
  if (containsJsx(fn)) return false;

  return !readsArgumentsOrEval(own.module, fn);
}

function readsArgumentsOrEval(module: Module, fn: Node): boolean {
  let found = false;
  walk(fn, {
    enter: (node, ctx) => {
      // A nested non-arrow function has its own `arguments`.
      if (node !== fn && is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
        return;
      }
      const global = (id: Node) => is.Identifier(id) && module.referenceOf(id)?.binding === null;
      const readsArguments = is.Identifier(node) && node.name === 'arguments' && global(node);
      const callsEval = is.CallExpression(node) && is.Identifier(node.callee) && node.callee.name === 'eval' && global(node.callee);
      if (readsArguments || callsEval || is.WithStatement(node)) {
        found = true;
        ctx.stop();
      }
    },
  });
  return found;
}

/**
 * Mark the plans whose call is self-reporting. A call given a package's value stays a
 * general observation: such a value can change where only that observation looks
 * (`package-values.ts`).
 */
export function markCompiledCalls(plans: readonly MutationPlan[], graph: SemanticGraph): readonly MutationPlan[] {
  let changed = false;
  const marked = plans.map((plan) => {
    if (plan.kind !== 'call' || plan.chained === true || plan.method !== undefined || plan.compiled === true) return plan;
    if (!is.CallExpression(plan.operation)) return plan;
    if (plan.targets.some((target) => holdsPackageValue(target.binding.binding))) return plan;

    const module = plan.targets[0]?.binding.binding.file;
    if (module === undefined || !compiledCallee(graph, module, plan.operation)) return plan;

    changed = true;
    return { ...plan, compiled: true };
  });
  return changed ? marked : plans;
}

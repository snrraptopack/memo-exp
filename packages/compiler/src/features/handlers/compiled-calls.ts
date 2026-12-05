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
import { intrinsicTag } from '../../core/plan/jsx';
import { ownFunctionOf } from '../../optimize/effects';
import { usesForeignCode } from './foreign-values';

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

/**
 * Where only the browser or the runtime calls a function, with an event or a node: a JSX event
 * attribute's value (`onClick={fn}`), a host element's ref callback (`ref={(node) => …}`) or the
 * listener given to `addEventListener(type, fn)`.
 */
function isListenerValue(module: Module, node: Node): boolean {
  const parent = module.parentOf(node);
  if (parent === null) return false;

  if (is.CallExpression(parent)) {
    const callee = parent.callee;
    return parent.arguments[1] === node && is.MemberExpression(callee) && !callee.computed
      && is.Identifier(callee.property) && callee.property.name === 'addEventListener';
  }

  if (!is.JSXExpressionContainer(parent)) return false;
  const attribute = module.parentOf(parent);
  if (attribute === null || !is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return false;
  if (/^on[A-Z]/.test(attribute.name.name)) return true;

  // A component's `ref` is an ordinary prop, which can be called with anything.
  const element = module.parentOf(module.parentOf(attribute) as Node);
  return attribute.name.name === 'ref' && element !== null && is.JSXElement(element) && intrinsicTag(element) !== null;
}

export function onlyAnEventListener(module: Module, fn: Node): boolean {
  if (isListenerValue(module, fn)) return true;

  // `const handle = (event) => …` or `function handle(event) { … }`, used only as a listener.
  const name = declaredName(module, fn);
  if (name === null) return false;

  const binding = module.bindings.find((candidate) => candidate.declarations[0] === name);
  if (binding === undefined) return false;

  const uses = binding.references.filter((reference) => !reference.inTypePosition);
  return uses.length > 0 && uses.every((reference) => !reference.isWrite && isListenerValue(module, reference.node));
}

/** The name `fn` is declared under: `function name() {}` or `const name = () => …`. */
function declaredName(module: Module, fn: Node): Node | null {
  if (is.FunctionDeclaration(fn)) return fn.id;

  const declarator = module.parentOf(fn);
  if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== fn || !is.Identifier(declarator.id)) {
    return null;
  }
  return declarator.id;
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
 * - functions naming a value foreign code made, or running code from text
 *   (`foreign-values.ts`, `usesForeignCode`): its getters and conversions report nothing;
 * - server-only modules, which are compiled as plain code and report nothing.
 */
export function compiledCallee(graph: SemanticGraph, module: Module, call: Call): boolean {
  const own = ownFunctionOf(module, call);
  if (own === null) return false;

  const fn = own.fn;
  if (!is.Function(fn) || fn.async || fn.generator) return false;
  if (graph.resolved.serverOnly(own.module)) return false;
  if (containsJsx(fn)) return false;
  // A getter of what foreign code made runs where no call shows, and reports nothing.
  if (usesForeignCode(own.module, fn)) return false;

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
 * An inline callback that reports every edit it makes while the call runs: synchronous, with
 * reported parameters and no `arguments` or `eval`. A known method given only such callbacks
 * needs no observation of its own (`optimize/methods.ts`). The caller must check that the
 * module is compiled for the browser: server-only code reports nothing.
 */
export function reportsItsEdits(module: Module, fn: Node): boolean {
  if (!is.Function(fn) || fn.async || fn.generator) return false;
  return reportsThroughParameters(module, fn) && !readsArgumentsOrEval(module, fn) && !usesForeignCode(module, fn);
}

/**
 * Mark the plans whose call is self-reporting. A call given a value foreign code made stays a
 * general observation: such a value can change where only that observation looks
 * (`foreign-values.ts`).
 */
export function markCompiledCalls(plans: readonly MutationPlan[], graph: SemanticGraph): readonly MutationPlan[] {
  let changed = false;
  const marked = plans.map((plan) => {
    if (plan.kind !== 'call' || plan.chained === true || plan.method !== undefined || plan.compiled === true) return plan;
    if (!is.CallExpression(plan.operation)) return plan;
    const module = plan.targets[0]?.binding.binding.file;
    if (module === undefined || usesForeignCode(module, plan.operation)) return plan;
    if (!compiledCallee(graph, module, plan.operation)) return plan;

    changed = true;
    return { ...plan, compiled: true };
  });
  return changed ? marked : plans;
}

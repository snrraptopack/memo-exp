/**
 * Which property reads may run code the compiler does not see: those of an object code outside the
 * program made, whose property can be a getter (`lib.config.next`, `window.sdk.label`). A program
 * that evaluates a component's sites together guards such a read as it guards a call
 * (`evaluation.ts`), so that it runs once.
 *
 * `mayBeForeign` (`features/handlers/foreign-values.ts`) says which expressions can give one of those
 * objects, and stops at a function's parameters. This follows them there: into the props of the
 * components an element names, and the arguments of the functions a call names. Everything in such a
 * function is taken for one, since a prop is unpacked in too many ways to follow. Data a request gave
 * (`$fetch`) is plain, and so is what the program writes itself, whose own getters `evaluation.ts` knows.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import {
  callsHostCode, certainlyForeign, hostSteps, inForeignProgram, mayBeForeign, memberDefinition, programFunctionOf,
} from '../../features/handlers/foreign-values';
import type { SemanticGraph } from '../graph';
import { functionIn } from '../resolve/functions';
import { findAll, type Module } from '../syntax';
import { intrinsicTag, unwrap } from './jsx';

export { callsHostCode, certainlyForeign, hostSteps, inForeignProgram, mayBeForeign, memberDefinition, programFunctionOf };

const given = new WeakMap<SemanticGraph, ReadonlySet<Node>>();

/** Whether reading a property of `object`, or making text of it, may run code the program does not have. */
export function mayRunForeign(graph: SemanticGraph, module: Module, object: Node): boolean {
  let handed = given.get(graph);
  if (handed === undefined) given.set(graph, handed = functionsGivenForeign(graph));
  return mayGiveForeign(module, object, handed);
}

function mayGiveForeign(module: Module, value: Node, handed: ReadonlySet<Node>): boolean {
  return mayBeForeign(module, value) || (handed.size > 0 && readsWithin(module, value, handed));
}

/** Whether `value` names something declared in one of `functions`. */
function readsWithin(module: Module, value: Node, functions: ReadonlySet<Node>): boolean {
  const inner = unwrap(value as never) as Node;
  if (is.Literal(inner) || is.Function(inner) || is.JSXElement(inner) || is.JSXFragment(inner)) return false;
  return findAll(inner, 'Identifier').some((name) => {
    const binding = module.referenceOf(name)?.binding;
    const declared = binding?.file === module ? binding.declarations[0] : undefined;
    if (declared === undefined) return false;
    for (const around of module.ancestors(declared)) {
      if (functions.has(around)) return true;
    }
    return false;
  });
}

/** The program's functions some element or call may give such an object, through any number of others. */
function functionsGivenForeign(graph: SemanticGraph): ReadonlySet<Node> {
  const passes: { readonly module: Module; readonly value: Node; readonly to: Node }[] = [];
  for (const { module } of graph.resolved.modules) {
    if (graph.resolved.serverOnly(module)) continue;
    const pass = (callee: Node, values: readonly (Node | null)[]) => {
      const to = functionIn(module, callee)?.fn;
      if (to === undefined || to.params.length === 0) return;
      for (const value of values) if (value !== null) passes.push({ module, value, to });
    };
    for (const element of findAll(module.program, 'JSXElement')) {
      if (intrinsicTag(element) !== null) continue;
      pass(element.openingElement.name, [
        ...element.openingElement.attributes.map((attribute) => is.JSXSpreadAttribute(attribute) ? attribute.argument
          : is.JSXExpressionContainer(attribute.value) ? attribute.value.expression : null),
        ...element.children.map((child) => is.JSXExpressionContainer(child) ? child.expression : null),
      ]);
    }
    for (const call of findAll(module.program, ['CallExpression', 'NewExpression'])) {
      pass(call.callee, call.arguments.map((argument) => is.SpreadElement(argument) ? argument.argument : argument));
      // `rows.map(show)`: a method hands its function what it holds.
      if (!is.MemberExpression(call.callee)) continue;
      for (const argument of call.arguments) pass(argument, [call.callee.object]);
    }
  }

  const handed = new Set<Node>();
  for (let before = -1; before !== handed.size;) {
    before = handed.size;
    for (const { module, value, to } of passes) {
      if (!handed.has(to) && mayGiveForeign(module, value, handed)) handed.add(to);
    }
  }
  return handed;
}

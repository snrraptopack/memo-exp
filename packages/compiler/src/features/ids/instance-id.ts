/**
 * `$id()`: an id unique to one use of a component (`wiki/compiler/components.md`, "Instance ids").
 *
 * A component used twice puts its markup on the page twice, so an id written in it as text
 * (`id="email"`) repeats, and the second copy's `<label for="email">` points at the first copy's
 * input. `$id()` gives each use its own value, which the author writes where it belongs:
 *
 *   const email = $id();
 *   return <p><label for={email}>Email</label><input id={email} /></p>;
 *
 * The value comes from the instance's place in the tree (`runtime/src/components.ts`, `childId`),
 * which the server and the browser number the same way, so the page the server wrote keeps its ids
 * when the browser adopts it. Each `$id()` in a component is numbered by its order in the source,
 * so two calls give two ids. Nothing else is renamed: ids written as text stay as written.
 *
 * `$id` is a marker like `$snapshot`: only a declaration's initializer directly in a component's
 * body may call it, with no arguments. A module that declares or assigns its own `$id` has an
 * ordinary function.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { CompileError, type Explanation } from '../../core/diagnostics';
import type { Resolved } from '../../core/resolve';
import { instanceIdCalls } from '../../core/resolve/ambient';
import type { FunctionNode } from '../../core/resolve/functions';
import { unresolvedReferences, type Module } from '../../core/syntax';
import { expression } from '../../core/emit/quote';

type CallNode = Extract<Node, { type: 'CallExpression' }>;

/** The innermost function around `node`, or null at the top of the module. */
function enclosingFunction(module: Module, node: Node): FunctionNode | null {
  for (let current = module.parentOf(node); current !== null; current = module.parentOf(current)) {
    if (is.Function(current)) return current as FunctionNode;
  }
  return null;
}

/**
 * Throws a `CompileError` at the first `$id` that is not `const name = $id()` directly in a
 * component's body: `$id` as a value, given arguments, inside an expression, at the top of a
 * module, or in a function inside the component (an event handler, a `.map` callback).
 */
export function checkInstanceIds(resolved: Resolved, components: ReadonlySet<FunctionNode>): void {
  for (const entry of resolved.modules) {
    const module = entry.module;
    const fail = (explanation: Explanation, at: number): never => {
      throw CompileError.at(explanation, entry.path, module.source, at);
    };
    const references = unresolvedReferences(module).filter((reference) => !reference.inTypePosition && reference.name === '$id');
    // A module that assigns `$id` itself has an ordinary function of that name.
    if (references.length === 0 || references.some((reference) => reference.isWrite)) continue;
    for (const reference of references) {
      const call = module.parentOf(reference.node);
      if (call === null || !is.CallExpression(call) || call.callee !== reference.node) {
        fail({
          what: '`$id` is used here as a value instead of being called',
          why: 'The compiler replaces each `$id()` call with the id of the component instance, so there is no `$id` function to pass around.',
          fix: 'Call it where the id is declared, in the component\'s body.',
          example: { before: 'const makeId = $id;', after: 'const id = $id();' },
          code: 'AW-I001',
        }, reference.node.start);
      }
    }
    for (const call of instanceIdCalls(module)) {
      if (call.arguments.length > 0) {
        fail({
          what: '`$id()` is given an argument',
          why: 'Each call already gives a different id, so there is nothing for an argument to choose.',
          fix: 'Remove the argument. For several ids, call `$id()` once for each.',
          example: { before: "const email = $id('email');", after: 'const email = $id();\nconst hint = $id();' },
          code: 'AW-I001',
        }, call.start);
      }
      const declarator = module.parentOf(call);
      if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== call) {
        fail({
          what: '`$id()` is called inside an expression',
          why: 'The id has to be the same everywhere the component uses it, so it is kept in one constant.',
          fix: 'Declare it as a constant of its own, then use the constant in the markup.',
          example: { before: '<input id={`email-${$id()}`} />', after: 'const email = $id();\n<label for={email}>Email</label>\n<input id={email} />' },
          code: 'AW-I001',
        }, call.start);
      }
      const owner = enclosingFunction(module, call);
      if (owner === null || !components.has(owner)) {
        fail({
          what: owner === null
            ? '`$id()` is called at the top of the module'
            : '`$id()` is called inside a function that isn\'t a component (an event handler, a `.map` callback or a helper)',
          why: owner === null
            ? 'It gives an id for one use of a component, and at the top of the module no component is being used yet.'
            : 'It gives an id for one use of a component, and that function can run many times for one use.',
          fix: 'Call it directly in the component\'s body. A list row that needs its own ids is written as a component.',
          example: {
            before: 'items.map((item) => { const id = $id(); return <input id={id} />; })',
            after: 'function Row() { const id = $id(); return <input id={id} />; }\nitems.map((item) => <Row />)',
          },
          code: 'AW-I001',
        }, call.start);
      }
    }
  }
}

/**
 * Each `$id()` becomes `runtime.instanceId(<component id>, <n>)`, `n` its order among the
 * component's calls. `idOf` names the component's instance-id parameter.
 */
export function emitInstanceIds(
  module: Module,
  runtime: string,
  idOf: (component: FunctionNode) => string,
  replacements: Map<Node, Node>,
): void {
  const counts = new Map<FunctionNode, number>();
  const calls = [...instanceIdCalls(module)].sort((left, right) => left.start - right.start);
  for (const call of calls as CallNode[]) {
    const owner = enclosingFunction(module, call)!;
    const index = counts.get(owner) ?? 0;
    counts.set(owner, index + 1);
    replacements.set(call, expression(`$$runtime.instanceId($$id, ${index})`, { runtime, id: idOf(owner) }));
  }
}

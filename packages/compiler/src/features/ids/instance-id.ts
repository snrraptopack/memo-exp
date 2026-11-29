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
import { CompileError } from '../../core/diagnostics';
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
    const fail = (message: string, at: number): never => {
      throw CompileError.at(message, entry.path, module.source, at);
    };
    const references = unresolvedReferences(module).filter((reference) => !reference.inTypePosition && reference.name === '$id');
    // A module that assigns `$id` itself has an ordinary function of that name.
    if (references.length === 0 || references.some((reference) => reference.isWrite)) continue;
    for (const reference of references) {
      const call = module.parentOf(reference.node);
      if (call === null || !is.CallExpression(call) || call.callee !== reference.node) {
        fail('`$id` is used here as a value, but it must be called where an id is declared: `const id = $id();`. '
          + 'The compiler replaces each call with the id of the component instance, so there is no `$id` function at run time.', reference.node.start);
      }
    }
    for (const call of instanceIdCalls(module)) {
      if (call.arguments.length > 0) {
        fail('`$id()` takes no arguments: each call already gives a different id. '
          + 'For several ids, call it once for each: `const email = $id(); const hint = $id();`.', call.start);
      }
      const declarator = module.parentOf(call);
      if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== call) {
        fail('`$id()` must be the whole initializer of a declaration, as in `const id = $id();`. '
          + 'Keep the id in a constant, then use it in the markup: `<label for={id}>` and `<input id={id}>`.', call.start);
      }
      const owner = enclosingFunction(module, call);
      if (owner === null || !components.has(owner)) {
        const where = owner === null
          ? 'at the top of the module, where no component instance exists yet'
          : 'inside a function that is not a component (an event handler, a `.map` callback or a helper), which can run many times for one instance';
        fail(`\`$id()\` is called ${where}. It gives an id for one use of a component, so call it directly in the component's body: `
          + '`function Field() { const id = $id(); return <input id={id} />; }`. A list row that needs its own ids is written as a component.', call.start);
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

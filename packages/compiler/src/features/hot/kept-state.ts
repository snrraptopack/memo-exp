/**
 * State an edited component keeps in a dev server (`wiki/compiler/project.md`, "Hot replacement").
 *
 * A component's `let count = 0` starts from `keepState(id, slot, 0, () => count)`: the hot runtime
 * reads the value when an edit replaces the instance, and starts the new one from it. The slot is
 * the component's key and the declaration as written, so changing `0`, renaming `count` or
 * removing it starts that state over, which is how an author asks for the new beginning.
 *
 * Only state that starts from a value written out. One that starts from code (`load()`, a prop, a
 * server function's result) starts over: the edit may have changed what that code gives.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { unwrap, type Module } from '../../core/syntax';
import type { ComponentPlan } from '../../core/plan';
import { expression, stringLiteral } from '../../core/emit/quote';

/** Adds to `replacements` the first value of each state `component` keeps. */
export function keepComponentState(
  component: ComponentPlan,
  module: Module,
  /** The component's key and the name its instance's id has in the output. */
  { key, id }: { readonly key: string; readonly id: string },
  runtime: string,
  replacements: Map<Node, Node>,
): void {
  const taken = new Set(component.takeovers);
  for (const node of component.state) {
    const init = taken.has(node) ? null : writtenValue(node.binding, module, component.fn);
    if (init === null || replacements.has(init)) continue;
    const name = node.binding.name;
    replacements.set(init, expression('$$runtime.keepState($$id, $$slot, $$value, () => $$name)', {
      runtime, id, name, value: init,
      slot: stringLiteral(`${key} ${name} = ${module.source.slice(init.start, init.end)}`),
    }));
  }
}

/** The value `binding` starts from, when a statement of `fn`'s own body declares it with one written out. */
function writtenValue(binding: Binding, module: Module, fn: Node): Node | null {
  if (binding.file !== module || binding.declarations.length !== 1) return null;
  const name = binding.declarations[0]!;
  const declarator = module.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init == null) return null;
  const declaration = module.parentOf(declarator);
  const body = declaration === null ? null : module.parentOf(declaration);
  if (body === null || !is.BlockStatement(body) || module.parentOf(body) !== fn) return null;
  return isWrittenOut(declarator.init) ? declarator.init : null;
}

/** Literals, and object and array literals of them. A function in one is the edited code's own. */
function isWrittenOut(value: Node): boolean {
  const node = unwrap(value);
  if (is.Literal(node)) return !('regex' in node);
  if (is.Identifier(node)) return node.name === 'undefined';
  if (is.TemplateLiteral(node)) return node.expressions.length === 0;
  if (is.UnaryExpression(node)) return node.operator !== 'delete' && is.Literal(node.argument);
  if (is.ArrayExpression(node)) {
    return node.elements.every((element) => element !== null && isWrittenOut(element));
  }
  if (is.ObjectExpression(node)) {
    return node.properties.every((property) => is.Property(property) && property.kind === 'init'
      && !property.computed && isWrittenOut(property.value));
  }
  return false;
}

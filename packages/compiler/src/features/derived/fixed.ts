/**
 * Declarations whose value can never change once they have run: `const [a, setA] = pair(1)`,
 * `const money = new Intl.NumberFormat('en')`, `const rows = JSON.parse('[]')`.
 *
 * A component's setup statement that calls code the compiler can't see is run inside a
 * computation, so whatever compiled code it reaches can report a read (`trackRead`), and it is
 * run again in `_update` when one of those reads changes. A declaration proven here to reach no
 * read that can change has nothing to report: it runs once, as written, with no computation and
 * no branch to run it again (FINALIZE P10).
 *
 * The proof follows the value through everything that runs while the declaration does. Each
 * value is a primitive, a fresh array or object made here, a built-in's result, or a function;
 * so nothing it does when read, converted or iterated can run the program's code:
 * - a name read is a local of the code being run, a function or literal constant the program
 *   never reassigns, or a built-in global the program never writes (`STABLE_GLOBALS`, `Intl`);
 * - a call is of a built-in, of a known read-only method on a built-in value, or of the
 *   program's own function, which is followed in turn; a callback given to a call is followed
 *   too, as it runs during the call;
 * - no member is read but a callee's (a getter could be the program's code), no object has a
 *   getter, a function value or a key JavaScript calls by itself (`toString`, `toJSON`), and no
 *   `this`, `await` or tagged template.
 * What it writes is `effectFree`'s question, asked first.
 */
import { walk, type Node, type VariableDeclarator } from 'yuku';
import { is } from 'yuku/utils';
import type { Binding, Module } from '../../core/resolve';
import { importedDefinition } from '../../core/resolve';
import { effectFree, ownFunctionOf, STABLE_GLOBALS } from '../../optimize/effects';

/** Keys JavaScript calls without being asked: converting, serializing or awaiting the object. */
const IMPLICIT_KEYS = new Set(['toString', 'valueOf', 'toJSON', 'toLocaleString', 'then']);

/** Built-in globals a fixed value may read: those that never read reactive state. */
function fixedGlobal(name: string): boolean {
  return STABLE_GLOBALS.has(name) || name === 'Intl' || name === 'Date';
}

/**
 * Whether `declarator` gives the same value however often it runs, so that it needs running only
 * once: what it reads can never change, and it writes nothing outside its own locals.
 */
export function fixedDeclaration(
  module: Module,
  declarator: VariableDeclarator,
  isStaticData?: (binding: Binding) => boolean,
): boolean {
  const init = declarator.init;
  if (init === null || !effectFree(module, init, { ownFunctions: true, isStaticData })) return false;
  if (!destructuresSafely(module, declarator.id, init)) return false;
  return runsFixed(module, init, init, new Set(), isStaticData);
}

/**
 * `const [a, setA] = …` and `const { a } = …` read the value they take apart: iterating it, or
 * reading its keys. That runs no code of the program's only when the value is an array or a
 * plain object made here, directly or as what every `return` of the program's own function
 * gives. Each name taken is a plain name: a default or a nested pattern would run more.
 */
function destructuresSafely(module: Module, id: Node, init: Node): boolean {
  if (is.Identifier(id)) return true;

  const plain = (target: Node | null) => target === null || is.Identifier(target)
    || (is.RestElement(target) && is.Identifier(target.argument));
  if (is.ArrayPattern(id)) {
    if (!id.elements.every(plain)) return false;
    return madeHere(module, init, (value) => is.ArrayExpression(value));
  }
  if (is.ObjectPattern(id)) {
    const names = id.properties.every((property) => is.RestElement(property)
      ? is.Identifier(property.argument)
      : !property.computed && is.Identifier(property.value));
    return names && madeHere(module, init, (value) => is.ObjectExpression(value));
  }
  return false;
}

/** `(value)` as `value`: `(n) => ({ x: n })` returns the object inside the parentheses. */
function unwrapped(node: Node): Node {
  return is.ParenthesizedExpression(node) ? unwrapped(node.expression) : node;
}

/** `value` is made by `made`, or is a call of the program's own function whose every return is. */
function madeHere(module: Module, value: Node, test: (value: Node) => boolean): boolean {
  const made = (node: Node) => test(unwrapped(node));
  if (made(value)) return true;
  value = unwrapped(value);
  if (!is.CallExpression(value)) return false;

  const own = ownFunctionOf(module, value);
  if (own === null || !is.Function(own.fn) || own.fn.body === null) return false;
  if (!is.BlockStatement(own.fn.body)) return made(own.fn.body);

  const returns: Node[] = [];
  walk(own.fn.body, {
    enter(node, context) {
      if (is.Function(node)) {
        context.skip();
      } else if (is.ReturnStatement(node)) {
        returns.push(node);
      }
    },
  });
  // Ending with a `return` means no path falls off the end and gives `undefined`.
  const last = own.fn.body.body.at(-1);
  return last !== undefined && is.ReturnStatement(last)
    && returns.every((statement) => is.ReturnStatement(statement) && statement.argument !== null && made(statement.argument));
}

/**
 * Running `code` reaches no read that can change. `frame` is the function (or initializer) the
 * code runs in: a name it declares is a local, holding only values this proof allows.
 */
function runsFixed(
  module: Module,
  code: Node,
  frame: Node,
  visited: Set<Node>,
  isStaticData?: (binding: Binding) => boolean,
): boolean {
  let fixed = true;
  const fail = (context: { stop(): void }) => {
    fixed = false;
    context.stop();
  };

  walk(code, {
    enter: (node, context) => {
      // A function made here does not run here, unless a call it is given to runs it (below).
      if (node !== code && is.Function(node)) {
        context.skip();
        return;
      }

      if (is.ThisExpression(node) || is.Super(node) || is.MetaProperty(node) || is.AwaitExpression(node)
        || is.YieldExpression(node) || is.TaggedTemplateExpression(node) || is.ImportExpression(node)
        || is.Class(node)) {
        fail(context);
        return;
      }

      if (is.Identifier(node)) {
        const reference = module.referenceOf(node);
        if (reference === null || reference.inTypePosition || reference.isWrite) return;
        if (!fixedName(module, reference.binding, node.name, frame, isStaticData)) fail(context);
        return;
      }

      if (is.MemberExpression(node)) {
        const parent = context.parent;
        const callee = (is.CallExpression(parent) || is.NewExpression(parent)) && parent.callee === node;
        if (isStaticData !== undefined && !callee && is.Identifier(node.object)) {
          const binding = module.referenceOf(node.object)?.binding;
          const definition = binding == null ? null : importedDefinition(binding) ?? binding;
          if (definition !== null && isStaticData(definition) && (!node.computed || isLiteral(node.property))) {
            return;
          }
        }
        if (!callee || node.computed || !builtInValue(module, node.object, isStaticData)) fail(context);
        return;
      }

      if (is.Property(node) && context.parent !== null && is.ObjectExpression(context.parent)) {
        const key = !node.computed && is.Identifier(node.key) ? node.key.name
          : is.Literal(node.key) ? String(node.key.value) : null;
        if (node.kind !== 'init' || node.method || node.computed || key === null || IMPLICIT_KEYS.has(key)
          || is.Function(node.value)) {
          fail(context);
        }
        return;
      }
      if (is.SpreadElement(node) && context.parent !== null && is.ObjectExpression(context.parent)) {
        fail(context);
        return;
      }

      if (is.CallExpression(node) || is.NewExpression(node)) {
        // A callback runs during the call: what it reads counts, in the frame it was written in.
        for (const argument of node.arguments) {
          if (is.Function(argument) && !runsFixed(module, argument, frame, visited, isStaticData)) {
            fail(context);
            return;
          }
        }
        if (is.CallExpression(node)) {
          const own = ownFunctionOf(module, node);
          if (own !== null && !visited.has(own.fn)) {
            visited.add(own.fn);
            // The whole function: its parameters' defaults run too.
            if (!is.Function(own.fn) || own.fn.async || own.fn.generator || own.fn.body === null
              || !runsFixed(own.module, own.fn, own.fn, visited, isStaticData)) {
              fail(context);
            }
          }
        }
      }
    },
  });
  return fixed;
}

/**
 * A name whose value is fixed: a local of `frame`, a built-in global, or a function or literal
 * constant of the program that nothing reassigns.
 */
function fixedName(
  module: Module,
  binding: Binding | null,
  name: string,
  frame: Node,
  isStaticData?: (binding: Binding) => boolean,
): boolean {
  if (binding === null) return fixedGlobal(name);

  const declared = binding.declarations[0];
  if (declared === undefined) return false;
  if (binding.file === module && declared.start >= frame.start && declared.end <= frame.end) return true;

  const definition = importedDefinition(binding) ?? binding;
  if (isStaticData?.(definition) === true) return true;
  if (definition.references.some((reference) => reference.isWrite)) return false;
  const name0 = definition.declarations[0];
  if (name0 === undefined) return false;
  const parent = definition.file.parentOf(name0);
  if (parent === null) return false;
  if (is.FunctionDeclaration(parent) && parent.id === name0) return !parent.async && !parent.generator;
  if (!is.VariableDeclarator(parent) || parent.id !== name0 || parent.init === null) return false;
  const declaration = definition.file.parentOf(parent);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  return is.Function(parent.init) || isLiteral(parent.init);
}

/** `'text'`, `2`, `-1`, `true`, `null`, or a template without holes. */
function isLiteral(value: Node): boolean {
  const inner = is.UnaryExpression(value) && (value.operator === '-' || value.operator === '+' || value.operator === '!')
    ? value.argument
    : value;
  if (is.TemplateLiteral(inner)) return inner.expressions.length === 0;
  return is.Literal(inner) && !('regex' in inner && inner.regex != null);
}

/**
 * A receiver whose methods are the host's: a built-in namespace (`JSON`, `Math`, `Intl`), a
 * literal or array made here, a fixed built-in made with `new`, or the result of such a call.
 */
function builtInValue(module: Module, node: Node, isStaticData?: (binding: Binding) => boolean): boolean {
  if (is.Identifier(node)) {
    const binding = module.referenceOf(node)?.binding;
    if (binding == null) return fixedGlobal(node.name);
    if (isStaticData !== undefined) {
      const def = importedDefinition(binding) ?? binding;
      if (isStaticData(def)) return true;
    }
    return false;
  }
  if (is.Literal(node) || is.TemplateLiteral(node) || is.ArrayExpression(node)) return true;
  if (is.NewExpression(node)) {
    const callee = node.callee;
    return (is.Identifier(callee) && builtInValue(module, callee, isStaticData))
      || (is.MemberExpression(callee) && !callee.computed && builtInValue(module, callee.object, isStaticData));
  }
  if (is.CallExpression(node) && is.MemberExpression(node.callee)) return builtInValue(module, node.callee.object, isStaticData);
  return false;
}

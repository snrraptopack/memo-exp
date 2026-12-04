/**
 * Whether reading a property may run code the compiler cannot see: a getter or
 * a proxy trap can read state that the expression does not name. Such a read
 * makes its computation opaque (`wiki/compiler/state-and-derived.md`).
 *
 * Two kinds of object are known not to:
 * - a host global the program never writes (`Math.PI`, `document.title`;
 *   `globals.ts`);
 * - constant plain data: a binding that is never written, initialized with an
 *   object or array literal of literals, with no accessors or spreads
 *   (`const sizes = ['s', 'm']`, `const config = { title: 'x' }`). An import of
 *   such a binding counts too.
 *
 * Every other object may have accessors, so its property reads stay opaque.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../syntax';
import { isWrittenGlobal } from './globals';
import type { Resolved } from '.';
import { importedBinding, namespaceModule } from './exports';
import { conversionChecks } from './conversions';
import { sealedLiterals } from './sealed';

export interface PropertyReads {
  /** True when reading `member` may run code that reads other values. */
  mayRunCode(module: Module, member: Node): boolean;
  /**
   * The same for a pattern: `const { value } = box` reads a property as much as `box.value`
   * does, and an array pattern runs the value's iterator.
   */
  patternMayRunCode(module: Module, pattern: Node): boolean;
  /**
   * The same for converting a value to a string or number, which calls its own `toString`,
   * `valueOf` or `Symbol.toPrimitive` (`conversions.ts`). `value` is the converted expression.
   */
  conversionMayRunCode(module: Module, value: Node): boolean;
  /**
   * Whether `value` is proven a primitive, which converts without calling any method. Unlike
   * `conversionMayRunCode`, it trusts no scan of the program and no built-in prototype
   * (`conversions.ts`).
   */
  conversionRunsNoCode(module: Module, value: Node): boolean;
  /**
   * What `member` reads, when it reads an own data property of a literal no other code can reach,
   * which runs no code whatever the built-in prototypes hold (`sealed.ts`); else `null`.
   */
  ownProperty(module: Module, member: Node): Node | null;
}

export function propertyReads(resolved: Resolved): PropertyReads {
  const plain = new Map<Binding, boolean>();

  function isPlainData(binding: Binding): boolean {
    let known = plain.get(binding);
    if (known === undefined) {
      known = resolved.writesOf(binding).length === 0 && plainInitializer(binding);
      plain.set(binding, known);
    }
    return known;
  }

  function mayRunCode(module: Module, member: Node): boolean {
    const root = memberRoot(member);
    if (!is.Identifier(root)) return true;

    const reference = module.referenceOf(root);
    if (reference === null) return true;
    if (reference.binding === null) {
      // Not a global: what a function was called with, which is different each call.
      return reference.name === 'arguments' || isWrittenGlobal(resolved.globals, reference.name);
    }
    // A module namespace's properties are its exports' live bindings, with no getters: reading
    // `config.title` runs no code. What the export holds is another question (`config.user.name`).
    if (namespaceModule(reference.binding) !== null) {
      return !(is.MemberExpression(member) && unwrapped(member.object) === root);
    }
    return !isPlainData(definitionOf(reference.binding));
  }

  const ownProperty = sealedLiterals(resolved);
  const conversions = conversionChecks(resolved, isPlainData, ownProperty);
  return {
    mayRunCode,
    conversionMayRunCode: conversions.mayRunCode,
    conversionRunsNoCode: conversions.runsNoCode,
    ownProperty,
    patternMayRunCode(module, pattern) {
      const parent = module.parentOf(pattern);

      // Nothing is known about a parameter's value.
      if (is.Function(parent)) return parent.params.includes(pattern as never);

      if (is.VariableDeclarator(parent) && parent.id === pattern) {
        if (parent.init !== null) return mayRunCode(module, parent.init);
        const loop = module.parentOf(module.parentOf(parent)!);
        return is.ForOfStatement(loop) && mayRunCode(module, loop.right);
      }
      if (is.AssignmentExpression(parent) && parent.left === pattern) {
        return mayRunCode(module, parent.right);
      }

      // An inner pattern reads what the outer one read, which is already counted.
      return false;
    },
  };
}

/** `a` in `a.b[c].d`, past `(a)`, `a!` and `a as T`. */
function memberRoot(member: Node): Node {
  let current = member;
  while (true) {
    if (is.MemberExpression(current)) {
      current = current.object;
    } else if (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current)
      || is.TSAsExpression(current) || is.TSSatisfiesExpression(current)) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

/** `node` past `(…)`, `!` and `as T`. */
function unwrapped(node: Node): Node {
  let current = node;
  while (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current)
    || is.TSAsExpression(current) || is.TSSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

/**
 * A binding whose value never changes: a function or class nothing assigns, or a `const`-like
 * binding holding literals and functions that nothing writes. Reading it through a namespace
 * needs no observer.
 */
export function neverChanges(resolved: Resolved, binding: Binding): boolean {
  if (resolved.writesOf(binding).length > 0) return false;

  const name = binding.declarations[0];
  if (name === undefined) return false;

  const declarator = binding.file.parentOf(name);
  if (!is.VariableDeclarator(declarator)) return true;
  return declarator.id === name && declarator.init !== null && isPlainValue(declarator.init);
}

/** The binding an import names, or the binding itself. */
function definitionOf(binding: Binding): Binding {
  const definition = importedBinding(binding);
  return definition ?? binding;
}

function plainInitializer(binding: Binding): boolean {
  const name = binding.declarations[0];
  if (name === undefined) return false;
  const declarator = binding.file.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) {
    return false;
  }
  const init = declarator.init;
  return (is.ObjectExpression(init) || is.ArrayExpression(init)) && isPlainValue(init);
}

/** Literals, and object and array literals made only of them. Functions may be values. */
function isPlainValue(node: Node): boolean {
  if (is.Literal(node)) return true;
  if (is.TemplateLiteral(node)) return node.expressions.length === 0;
  if (is.Function(node)) return true;
  if (is.UnaryExpression(node)) {
    return (node.operator === '-' || node.operator === '+') && is.Literal(node.argument);
  }
  if (is.ArrayExpression(node)) {
    return node.elements.every((element) => element === null || isPlainValue(element));
  }
  if (is.ObjectExpression(node)) {
    return node.properties.every((property) => {
      // A getter or setter runs code on access; a spread copies an unknown object.
      if (!is.Property(property) || property.kind !== 'init' || property.computed) return false;
      return isPlainValue(property.value);
    });
  }
  return false;
}

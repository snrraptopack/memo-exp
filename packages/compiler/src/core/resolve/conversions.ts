/**
 * Implicit conversions (`wiki/compiler/state-and-derived.md`, "Conversions").
 *
 * JavaScript turns an object into a string or number by calling its own `Symbol.toPrimitive`,
 * `valueOf` or `toString`: in `${box}`, `'' + box`, `box < 2`, `+box`, `list[box]`, and when a
 * text or attribute site shows it. Such a method is the program's code, and what it reads is read
 * by the conversion, unseen by the expression: `${{ toString: () => count }}` reads `count`.
 *
 * Over-approximation is safe, and the usual program costs nothing: a conversion may run the
 * program's code only if the program defines one of those methods somewhere, and only for a
 * value that may be an object. A primitive (`${count}` with `let count = 0`), plain literal data
 * and the host's own values run none.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';
import type { Module } from '../syntax';
import { isWrittenGlobal } from './globals';
import type { Resolved } from '.';
import { importedBinding } from './exports';

/** The methods a conversion calls. */
const CONVERSION_KEYS = new Set(['toString', 'valueOf']);

/** Operators whose operands are converted: everything but `===`, `!==`, `in`, `instanceof`. */
const CONVERTING_BINARY = new Set([
  '+', '-', '*', '/', '%', '**', '<', '>', '<=', '>=', '==', '!=', '&', '|', '^', '<<', '>>', '>>>',
]);
const CONVERTING_UNARY = new Set(['+', '-', '~']);
/** Compound assignments whose result is the operator's, not one of the operands. */
const LOGICAL_ASSIGNMENT = new Set(['&&=', '||=', '??=']);

/** Global functions that always return a primitive. */
const PRIMITIVE_GLOBALS = new Set(['String', 'Number', 'Boolean', 'BigInt', 'parseInt', 'parseFloat', 'isNaN', 'isFinite']);

/**
 * The operands `node` converts: the parts of a template, the operands of `+` or `<`, what `+x`,
 * `x++` and `x += 1` read, and a computed key. A tagged template passes its parts unconverted.
 */
export function convertedOperands(module: Module, node: Node): readonly Node[] {
  if (is.TemplateLiteral(node)) {
    return is.TaggedTemplateExpression(module.parentOf(node)) ? [] : node.expressions;
  }
  if (is.BinaryExpression(node)) return CONVERTING_BINARY.has(node.operator) ? [node.left, node.right] : [];
  if (is.UnaryExpression(node)) return CONVERTING_UNARY.has(node.operator) ? [node.argument] : [];
  if (is.UpdateExpression(node)) return [node.argument];
  if (is.AssignmentExpression(node)) {
    return node.operator === '=' || LOGICAL_ASSIGNMENT.has(node.operator) ? [] : [node.left, node.right];
  }
  if (is.MemberExpression(node) && node.computed) return [node.property];
  if (is.JSXExpressionContainer(node) && !is.JSXEmptyExpression(node.expression)) {
    return shownAsText(module, node) ? [node.expression] : [];
  }
  return [];
}

/** Attributes that take something other than text: objects, functions, booleans, the framework's. */
const NOT_TEXT_ATTRIBUTES = new Set([
  'class', 'style', 'action', 'key', 'ref', 'children', 'suspend', 'leave', 'checked', 'selected', 'muted',
]);

/**
 * `{value}` in markup that shows it as text: a child (shown by the element, or by the component
 * it is given to), or an attribute of an element that takes text. A component's attributes are
 * props, passed as they are.
 */
function shownAsText(module: Module, container: Extract<Node, { type: 'JSXExpressionContainer' }>): boolean {
  const parent = module.parentOf(container);
  if (is.JSXElement(parent) || is.JSXFragment(parent)) return true;
  if (!is.JSXAttribute(parent) || !is.JSXIdentifier(parent.name)) return false;
  const name = parent.name.name;
  if (NOT_TEXT_ATTRIBUTES.has(name) || /^on[A-Z]/.test(name)) return false;
  const opening = module.parentOf(parent);
  return is.JSXOpeningElement(opening) && is.JSXIdentifier(opening.name) && /^[a-z]/.test(opening.name.name);
}

/** Whether converting a value may run the program's code, asked of the value's expression. */
export type ConversionCheck = (module: Module, value: Node) => boolean;

/**
 * `isPlainData`: a binding never written whose value is literal data, which has no conversion
 * methods of its own (`members.ts`).
 */
export function conversionCheck(resolved: Resolved, isPlainData: (binding: Binding) => boolean): ConversionCheck {
  if (!resolved.modules.some((entry) => definesConversion(entry.module))) return () => false;

  const primitiveBindings = new Map<Binding, boolean>();

  /** A binding that only ever holds primitives: its initial value and every value written to it. */
  function holdsPrimitives(binding: Binding): boolean {
    const known = primitiveBindings.get(binding);
    if (known !== undefined) return known;
    // A cycle (`let a = b; let b = a`) proves nothing.
    primitiveBindings.set(binding, false);

    const name = binding.declarations[0];
    const declarator = name === undefined ? null : binding.file.parentOf(name);
    let primitive = is.VariableDeclarator(declarator) && declarator.id === name && declarator.init !== null
      && isPrimitive(binding.file, declarator.init);
    for (const site of resolved.writesOf(binding)) {
      if (!primitive) break;
      const write = site.node;
      // `n++`, `n += 1` give a primitive; `n = value` gives the value; anything else edits an object.
      primitive = is.UpdateExpression(write) && site.path.length === 0
        || (is.AssignmentExpression(write) && site.path.length === 0 && is.Identifier(write.left)
          && (write.operator === '=' || LOGICAL_ASSIGNMENT.has(write.operator)
            ? isPrimitive(binding.file, write.right)
            : true));
    }
    primitiveBindings.set(binding, primitive);
    return primitive;
  }

  /** `value` is a primitive, or an object with no conversion of the program's own. */
  function isPrimitive(module: Module, value: Node): boolean {
    // Markup is a value of the framework's, which has no conversion of its own.
    if (is.Literal(value) || is.TemplateLiteral(value) || is.UnaryExpression(value) || is.UpdateExpression(value)
      || is.BinaryExpression(value) || is.ArrowFunctionExpression(value) || is.FunctionExpression(value)
      || is.JSXElement(value) || is.JSXFragment(value)) {
      return true;
    }
    if (is.ParenthesizedExpression(value) || is.TSNonNullExpression(value) || is.TSAsExpression(value)
      || is.TSSatisfiesExpression(value)) {
      return isPrimitive(module, value.expression);
    }
    if (is.LogicalExpression(value)) return isPrimitive(module, value.left) && isPrimitive(module, value.right);
    if (is.ConditionalExpression(value)) return isPrimitive(module, value.consequent) && isPrimitive(module, value.alternate);
    if (is.SequenceExpression(value)) return isPrimitive(module, value.expressions.at(-1)!);
    if (is.AssignmentExpression(value)) {
      return value.operator === '=' || LOGICAL_ASSIGNMENT.has(value.operator) ? isPrimitive(module, value.right) : true;
    }
    if (is.CallExpression(value) && is.Identifier(value.callee) && PRIMITIVE_GLOBALS.has(value.callee.name)) {
      return module.referenceOf(value.callee)?.binding === null && !isWrittenGlobal(resolved.globals, value.callee.name);
    }
    // `document.title`, `location.href`: a host value's members are the host's, unless the program
    // writes that global (`members.ts` asks the same of a property read).
    if (is.MemberExpression(value)) {
      let root: Node = value;
      while (is.MemberExpression(root)) root = root.object;
      const reference = is.Identifier(root) ? module.referenceOf(root) : null;
      return reference !== null && reference.binding === null && reference.name !== 'arguments'
        && !isWrittenGlobal(resolved.globals, reference.name);
    }
    if (is.Identifier(value)) {
      const reference = module.referenceOf(value);
      if (reference === null) return false;
      // A host value converts with the host's own methods, unless the program replaced it.
      if (reference.binding === null) return !isWrittenGlobal(resolved.globals, reference.name);
      const binding = importedBinding(reference.binding) ?? reference.binding;
      return (isPlainData(binding) && !literalConverts(binding)) || holdsPrimitives(binding);
    }
    return false;
  }

  return (module, value) => !isPrimitive(module, value);
}

/**
 * Plain data (`members.ts`) may hold functions: `{ toString: () => count }` is plain data with a
 * conversion of its own. Any object in the literal with such a key counts, as converting an array
 * converts its items.
 */
function literalConverts(binding: Binding): boolean {
  const name = binding.declarations[0];
  const declarator = name === undefined ? null : binding.file.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.init === null) return true;
  return findAll(declarator.init, ['Property']).some((property) => {
    return is.Property(property) && !property.computed
      && ((is.Identifier(property.key) && CONVERSION_KEYS.has(property.key.name))
        || (is.Literal(property.key) && typeof property.key.value === 'string' && CONVERSION_KEYS.has(property.key.value)));
  });
}

/**
 * The program gives some object a conversion of its own: a `toString` or `valueOf` method,
 * property or assignment, a `[Symbol.toPrimitive]` key, or either name passed as a string
 * (`Object.defineProperty(box, 'toString', …)`).
 */
function definesConversion(module: Module): boolean {
  const named = (key: Node) => (is.Identifier(key) && CONVERSION_KEYS.has(key.name))
    || (is.Literal(key) && typeof key.value === 'string' && CONVERSION_KEYS.has(key.value));
  const toPrimitive = (key: Node) => is.MemberExpression(key) && !key.computed && is.Identifier(key.property)
    && key.property.name === 'toPrimitive';

  for (const node of findAll(module.program, ['Property', 'MethodDefinition', 'PropertyDefinition', 'AssignmentExpression', 'Literal', 'MemberExpression'])) {
    if (is.Property(node) || is.MethodDefinition(node) || is.PropertyDefinition(node)) {
      if (node.computed ? toPrimitive(node.key) : named(node.key)) return true;
    } else if (is.AssignmentExpression(node)) {
      const target = node.left;
      if (is.MemberExpression(target) && (target.computed ? toPrimitive(target.property) || named(target.property) : named(target.property))) {
        return true;
      }
    } else if (is.Literal(node)) {
      if (named(node) && !is.Property(module.parentOf(node))) return true;
    } else if (toPrimitive(node)) {
      return true;
    }
  }
  return false;
}

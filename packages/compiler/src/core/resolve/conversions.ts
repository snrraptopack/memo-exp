/**
 * Implicit conversions (`wiki/compiler/state-and-derived.md`, "Conversions").
 *
 * JavaScript turns an object into a string or number by calling its own `Symbol.toPrimitive`,
 * `valueOf` or `toString`: in `${box}`, `'' + box`, `box < 2`, `+box`, `list[box]`, and when a
 * text or attribute site shows it. Such a method is the program's code, and what it reads is read
 * by the conversion, unseen by the expression: `${{ toString: () => count }}` reads `count`.
 *
 * Only a primitive (`${count}` with `let count = 0`, or `settings.limit` where a literal nothing
 * else reaches holds `3`; `sealed.ts`) is proven to run none (`runsNoCode`). For
 * reactivity, `mayRunCode` also trusts literal data, functions, markup and the host's values to
 * convert with built-in methods the program leaves alone, and answers "none" for every value when
 * no module names one of those methods. That keeps the usual program cheap but is not a proof: a
 * proxy's `get` trap, a name built at run time or a replaced `Array.prototype.toString` supplies a
 * method the scan cannot see (`FINALIZE.md`, D38).
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';
import type { Module } from '../syntax';
import { isWrittenGlobal } from './globals';
import type { Resolved } from '.';
import { importedBinding } from './exports';
import type { OwnPropertyRead } from './sealed';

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

/** A question about converting a value, asked of the value's expression. */
export type ConversionCheck = (module: Module, value: Node) => boolean;

export interface ConversionChecks {
  /**
   * Whether converting the value may read what the expression does not name, for reactivity. It
   * answers "no" for every value when no module names a conversion (`definesConversion`). That scan
   * proves nothing: a proxy's `get` trap or a name built at run time supplies a hook it cannot see.
   * The reactivity cost of a miss is stale text. Proving every value instead cost about 1.2 KB
   * gzipped per app (2026-12-04, Triaxis, Conduit, Common Ground; `FINALIZE.md`).
   */
  mayRunCode: ConversionCheck;
  /**
   * Whether the value is proven a primitive, which converts without calling any method. Nothing
   * that depends on what the program may do elsewhere counts: an object, even literal data,
   * converts through `Object.prototype` or `Array.prototype`, which the program may replace, and
   * a host value or a global function may have been replaced through an alias. `drops` in
   * `features/state/classify.ts` lets a value go only on this proof, since a miss there hands one
   * request's data to the next (reviews, 2026-12-04).
   */
  runsNoCode: ConversionCheck;
}

/**
 * `isPlainData`: a binding never written whose value is literal data, which has no conversion
 * methods of its own (`members.ts`). `ownProperty`: what a sealed literal's own property holds
 * (`sealed.ts`).
 */
export function conversionChecks(
  resolved: Resolved,
  isPlainData: (binding: Binding) => boolean,
  ownProperty: OwnPropertyRead,
): ConversionChecks {
  /** Per mode: trusting the host and the built-in prototypes, or proving a primitive. */
  const primitiveBindings = { trusted: new Map<Binding, boolean>(), proven: new Map<Binding, boolean>() };
  /** Property reads being followed to what they hold. */
  const asking = new Set<Node>();

  /** A binding that only ever holds primitives: its initial value and every value written to it. */
  function holdsPrimitives(binding: Binding, trust: boolean): boolean {
    const cache = trust ? primitiveBindings.trusted : primitiveBindings.proven;
    const known = cache.get(binding);
    if (known !== undefined) return known;
    // A cycle (`let a = b; let b = a`) proves nothing.
    cache.set(binding, false);

    const name = binding.declarations[0];
    const declarator = name === undefined ? null : binding.file.parentOf(name);
    let primitive = is.VariableDeclarator(declarator) && declarator.id === name && declarator.init !== null
      && isPrimitive(binding.file, declarator.init, trust);
    for (const site of resolved.writesOf(binding)) {
      if (!primitive) break;
      const write = site.node;
      // `n++`, `n += 1` give a primitive; `n = value` gives the value, and `n ||= value` the value
      // or what `n` held; anything else edits an object.
      primitive = is.UpdateExpression(write) && site.path.length === 0
        || (is.AssignmentExpression(write) && site.path.length === 0 && is.Identifier(write.left)
          && (write.operator === '=' || LOGICAL_ASSIGNMENT.has(write.operator)
            ? isPrimitive(binding.file, write.right, trust)
            : true));
    }
    cache.set(binding, primitive);
    return primitive;
  }

  /**
   * `value` is a primitive. Trusting (`trust`), for reactivity, it may also be an object that
   * converts with methods the program is assumed to leave alone: a function's, markup's, literal
   * data's and the host's.
   */
  function isPrimitive(module: Module, value: Node, trust: boolean): boolean {
    if (is.Literal(value)) return trust || !('regex' in value && value.regex);
    if (is.TemplateLiteral(value) || is.UnaryExpression(value) || is.UpdateExpression(value) || is.BinaryExpression(value)) {
      return true;
    }
    // Markup is a value of the framework's, which has no conversion of its own.
    if (is.ArrowFunctionExpression(value) || is.FunctionExpression(value) || is.JSXElement(value) || is.JSXFragment(value)) {
      return trust;
    }
    if (is.ParenthesizedExpression(value) || is.TSNonNullExpression(value) || is.TSAsExpression(value)
      || is.TSSatisfiesExpression(value)) {
      return isPrimitive(module, value.expression, trust);
    }
    if (is.LogicalExpression(value)) return isPrimitive(module, value.left, trust) && isPrimitive(module, value.right, trust);
    if (is.ConditionalExpression(value)) {
      return isPrimitive(module, value.consequent, trust) && isPrimitive(module, value.alternate, trust);
    }
    if (is.SequenceExpression(value)) return isPrimitive(module, value.expressions.at(-1)!, trust);
    if (is.AssignmentExpression(value)) {
      if (value.operator === '=') return isPrimitive(module, value.right, trust);
      // `a ||= b` is `a` or `b`.
      if (LOGICAL_ASSIGNMENT.has(value.operator)) {
        return isPrimitive(module, value.left, trust) && isPrimitive(module, value.right, trust);
      }
      return true;
    }
    // `settings.limit`, an own property of a literal nothing else reaches, holds what the literal
    // wrote there (`sealed.ts`). `const s = { a: s.a }` would ask the same node again.
    const held = is.MemberExpression(value) && !asking.has(value) ? ownProperty(module, value) : null;
    if (held !== null) {
      asking.add(value);
      try {
        return isPrimitive(module, held, trust);
      } finally {
        asking.delete(value);
      }
    }
    if (!trust) {
      if (!is.Identifier(value)) return false;
      const binding = module.referenceOf(value)?.binding;
      return binding !== undefined && binding !== null && holdsPrimitives(importedBinding(binding) ?? binding, false);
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
      return (isPlainData(binding) && !literalConverts(binding)) || holdsPrimitives(binding, true);
    }
    return false;
  }

  const named = resolved.modules.some((entry) => definesConversion(entry.module));
  return {
    mayRunCode: named ? (module, value) => !isPrimitive(module, value, true) : () => false,
    runsNoCode: (module, value) => isPrimitive(module, value, false),
  };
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

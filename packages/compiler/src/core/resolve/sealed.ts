/**
 * Sealed literals: objects no code but their own module's property reads can reach, so what an own
 * property holds is what the literal wrote there.
 *
 * Reading a property can run code: a getter, a proxy trap, or a getter `Object.prototype` gained for
 * a key the object does not have. An own data property runs none, but only while it stays one:
 * code that gets hold of the object can redefine it (`Object.defineProperty(alias, 'limit', …)`),
 * and an alias write is not a write of the binding (`writes.ts`). So the proof needs the object
 * never to leave its binding:
 *
 * - the binding is not exported and is declared once, with an object literal whose properties are
 *   plain `key: value` pairs or methods: no accessor, spread, computed key or `__proto__`;
 * - nothing writes it, and no code is made from text (`globals.ts`), which could reach any name;
 * - every reference reads one of the literal's own keys, `settings.limit` or `settings['limit']`,
 *   and only reads it: not as a method's receiver (`settings.limit()` gives the method the object
 *   as `this`), nor a target of an assignment, update, `delete` or pattern.
 *
 * `const settings = { limit: 3 }; … value.length < settings.limit` qualifies: nothing but that read
 * can reach `settings`. A reference that does anything else, `export { settings }` included, gives
 * up the proof for the binding (review, 2026-12-04: a private settings object was set up again on
 * every render once property reads stopped counting as safe).
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../syntax';
import type { Resolved } from '.';

/** What an own data property of a sealed literal holds, when `member` reads one; else `null`. */
export type OwnPropertyRead = (module: Module, member: Node) => Node | null;

export function sealedLiterals(resolved: Resolved): OwnPropertyRead {
  const known = new Map<Binding, ReadonlyMap<string, Node> | null>();

  function ownProperties(binding: Binding): ReadonlyMap<string, Node> | null {
    if (!known.has(binding)) known.set(binding, sealedProperties(resolved, binding));
    return known.get(binding)!;
  }

  return (module, member) => {
    if (!is.MemberExpression(member) || !is.Identifier(member.object)) return null;
    const binding = module.referenceOf(member.object)?.binding;
    const key = keyOf(member);
    if (binding === undefined || binding === null || key === null) return null;
    return ownProperties(binding)?.get(key) ?? null;
  };
}

/** The literal's own properties by key, when `binding` holds a sealed literal. */
function sealedProperties(resolved: Resolved, binding: Binding): ReadonlyMap<string, Node> | null {
  if (resolved.globals.fromText || binding.declarations.length !== 1 || resolved.writesOf(binding).length > 0) {
    return null;
  }
  const file = binding.file;
  const name = binding.declarations[0]!;
  const declarator = file.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) return null;
  const declaration = file.parentOf(declarator);
  if (declaration === null || is.ExportNamedDeclaration(file.parentOf(declaration))) return null;

  const literal = unwrapped(declarator.init);
  if (!is.ObjectExpression(literal)) return null;
  const own = new Map<string, Node>();
  for (const property of literal.properties) {
    if (!is.Property(property) || property.kind !== 'init' || property.computed) return null;
    const key = literalKey(property.key);
    if (key === null || key === '__proto__') return null;
    // A later key replaces an earlier one, as it does when the literal runs.
    own.set(key, property.value);
  }

  for (const reference of binding.references) {
    if (reference.inTypePosition) continue;
    const member = file.parentOf(reference.node);
    if (reference.isWrite || !is.MemberExpression(member) || member.object !== reference.node) return null;
    const key = keyOf(member);
    if (key === null || !own.has(key) || !onlyRead(file, member)) return null;
  }
  return own;
}

/**
 * Whether `member` is only read: not called with its object as `this`, nor written, deleted or
 * assigned to through a pattern. Parentheses and type assertions keep a member a callee.
 */
function onlyRead(file: Module, member: Node): boolean {
  let node = member;
  let parent = file.parentOf(node);
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent)
    || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent) || is.ChainExpression(parent))) {
    node = parent;
    parent = file.parentOf(node);
  }
  if (parent === null) return true;
  if (is.CallExpression(parent) || is.NewExpression(parent)) return parent.callee !== node;
  if (is.TaggedTemplateExpression(parent)) return parent.tag !== node;
  if (is.AssignmentExpression(parent)) return parent.left !== node;
  if (is.AssignmentPattern(parent)) return parent.left !== node;
  if (is.ForInStatement(parent) || is.ForOfStatement(parent)) return parent.left !== node;
  if (is.UnaryExpression(parent)) return parent.operator !== 'delete';
  if (is.UpdateExpression(parent) || is.ArrayPattern(parent) || is.RestElement(parent)) return false;
  // `({ a: settings.limit } = value)`: a property of a pattern is a target.
  return !(is.Property(parent) && parent.value === node && is.ObjectPattern(file.parentOf(parent)));
}

/** `limit` in `settings.limit`, `settings['limit']` or `settings[0]`; `null` for `settings[name]`. */
function keyOf(member: Extract<Node, { type: 'MemberExpression' }>): string | null {
  if (!member.computed) return is.Identifier(member.property) ? member.property.name : null;
  return is.Literal(member.property) ? literalKey(member.property) : null;
}

/** A property key written as a name, a string or a number. */
function literalKey(key: Node): string | null {
  if (is.Identifier(key)) return key.name;
  if (is.Literal(key) && (typeof key.value === 'string' || typeof key.value === 'number')) return String(key.value);
  return null;
}

/** `node` past `(…)`, `!`, `as T` and `satisfies T`: `{ limit: 3 } as const` is the literal. */
function unwrapped(node: Node): Node {
  let current = node;
  while (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current)
    || is.TSAsExpression(current) || is.TSSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

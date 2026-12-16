/** Component calls share value slots with stored JSX and list rows. */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import { attributeName, intrinsicTag, jsxAttributeName } from '../../core/plan/jsx';

export type ComponentCall = Extract<Node, { type: 'JSXElement' }>;

/** One field of a plain destructured props parameter: `active` and `on` in `{ active: on }`. */
export interface DestructuredProp {
  readonly key: string;
  readonly local: Extract<Node, { type: 'Identifier' }>;
}

/**
 * The fields of `{ item, active: on }`, where each one only reads a named prop into a
 * name. Anything that does more gives null: a default, a rest, a nested pattern or a
 * computed key runs code or copies the object. So does `key`, which a row takes out of
 * its props object.
 */
export function destructuredProps(param: Node): readonly DestructuredProp[] | null {
  if (!is.ObjectPattern(param)) return null;

  const fields: DestructuredProp[] = [];
  for (const property of param.properties) {
    if (is.RestElement(property) || property.computed || !is.Identifier(property.value)) return null;

    const key = is.Identifier(property.key) ? property.key.name
      : is.Literal(property.key) && typeof property.key.value === 'string' ? property.key.value
        : null;
    if (key === null || key === 'key') return null;

    fields.push({ key, local: property.value });
  }
  return fields;
}

/**
 * When every runtime reference to `props` is a read-only non-computed member access
 * (`props.item`) that cannot observe `props` as `this` or read an inherited `Object.prototype`
 * field, return the member nodes grouped by property name so the leaf can accept positional args.
 */
export function memberPropAccesses(
  module: Module,
  param: Extract<Node, { type: 'Identifier' }>,
  propNames: readonly string[],
): Map<string, Node[]> | null {
  const binding = module.bindings.find((candidate) => candidate.declarations[0] === param);
  if (binding === undefined) return null;
  const accesses = new Map<string, Node[]>();
  for (const reference of binding.references) {
    if (reference.inTypePosition) continue;
    const parent = module.parentOf(reference.node);
    if (
      reference.isWrite
      || !is.MemberExpression(parent)
      || parent.computed
      || parent.optional
      || parent.object !== reference.node
      || !is.Identifier(parent.property)
    ) {
      return null;
    }
    const grandparent = module.parentOf(parent);
    if (isCallReceiver(parent, grandparent) || isMutationTarget(parent, grandparent)) return null;
    const propName = parent.property.name;
    if (!propNames.includes(propName) && propName in Object.prototype) return null;
    let list = accesses.get(propName);
    if (list === undefined) accesses.set(propName, list = []);
    list.push(parent);
  }
  return accesses;
}

function isCallReceiver(member: Node, parent: Node | null): boolean {
  if (parent === null) return false;
  if (is.CallExpression(parent) && parent.callee === member) return true;
  if (is.TaggedTemplateExpression(parent) && parent.tag === member) return true;
  return false;
}

function isMutationTarget(node: Node, parent: Node | null): boolean {
  if (parent === null) return false;
  if (is.AssignmentExpression(parent) && parent.left === node) return true;
  if (is.UpdateExpression(parent) && parent.argument === node) return true;
  if (is.UnaryExpression(parent) && parent.operator === 'delete' && parent.argument === node) return true;
  if ((is.ForInStatement(parent) || is.ForOfStatement(parent)) && parent.left === node) return true;
  if (is.ArrayPattern(parent) || is.ObjectPattern(parent) || is.RestElement(parent)) return true;
  if (is.AssignmentPattern(parent) && parent.left === node) return true;
  return false;
}

/** Hosts with spreads or explicit children need ordered props application. */
export function isComponentCall(node: Node): node is ComponentCall {
  if (!is.JSXElement(node)) {
    return false;
  }
  if (intrinsicTag(node) === null) {
    return true;
  }
  return writesOneAttributeTwice(node) || node.openingElement.attributes.some((attribute) => {
    if (is.JSXSpreadAttribute(attribute)) {
      return true;
    }
    // Native JSX evaluates this prop before authored children overwrite it.
    // The component-value path already preserves that ordering and fallback.
    return is.JSXAttribute(attribute)
      && is.JSXIdentifier(attribute.name)
      && (attribute.name.name === 'children' || attribute.name.name === 'suspend');
  });
}

/**
 * `data-x={n} DATA-X={label}`, or `class` with `className`: HTML sees one attribute, and the later
 * one wins, including after `n` changes. Each site writes on its own, so only the ordered path keeps
 * that.
 */
function writesOneAttributeTwice(node: Extract<Node, { type: 'JSXElement' }>): boolean {
  const seen = new Set<string>();
  for (const attribute of node.openingElement.attributes) {
    if (!is.JSXAttribute(attribute)) continue;
    const name = attributeName(jsxAttributeName(attribute)).toLowerCase();
    if (seen.has(name)) return true;
    seen.add(name);
  }
  return false;
}

/**
 * The calls that turn items into rows, which the row cache and the row list can
 * stand in for (`row-reuse.ts`, `row-lists.ts`):
 *
 * - `items.map(row)`: one argument. The runtime still calls a receiver's own
 *   `map` when the receiver is not an array (`runtime/src/list-map.ts`).
 * - `Array.from(items, row)`: two arguments, with `Array` the host global, which
 *   the module never assigns, and no `from` the module defines itself
 *   (`redefinedNames`). JSX+ lowers a direct `for...of` loop in markup to this
 *   form (`packages/jsx-plus`, `wiki2/syntax.md`). The runtime collects the
 *   items as `Array.from` does (`iteratedItems`).
 *
 * Each form takes the callback as `(item, index)`. Whether the callback lets rows
 * be reused is decided separately (`rowReuse`); this only recognizes the shape.
 * An optional call (`items?.map(row)`) is not recognized here: methods.ts rejects
 * a short-circuiting chain for both forms.
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../core/syntax';
import { unwrap } from '../core/plan/jsx';
import { redefinedNames } from './method-facts';

type Call = Extract<Node, { type: 'CallExpression' }>;

export type MappingForm = 'map' | 'from';

export interface MappingCall {
  readonly form: MappingForm;
  /** What is iterated: the receiver of `map`, the first argument of `Array.from` (unwrapped from `.entries()` when `entries` is set). */
  readonly items: Node;
  readonly callback: Node;
  /** Set when `Array.from(provenArray.entries(), ([index, item]) => ...)` maps to `(item, index)` over `items`. */
  readonly entries?: {
    readonly item: string;
    readonly index: string;
    readonly itemNode: Node;
    readonly indexNode: Node;
  };
}

const ARRAY_RETURNING_METHODS = new Set([
  'slice', 'filter', 'map', 'flatMap', 'concat', 'toReversed', 'toSorted', 'toSpliced', 'with', 'flat', 'split',
]);

/** Whether `node` is provably an Array value (so `node.entries()` yields `[index, item]` pairs). */
export function isProvenArray(module: Module, node: Node, seen = new Set<Binding>()): boolean {
  const value = unwrap(node);
  if (is.ArrayExpression(value)) return true;
  if (is.ConditionalExpression(value)) {
    return isProvenArray(module, value.consequent, seen) && isProvenArray(module, value.alternate, seen);
  }
  if (is.CallExpression(value) && is.MemberExpression(value.callee) && !value.callee.computed
    && is.Identifier(value.callee.property)) {
    const prop = value.callee.property.name;
    if (prop === 'from' && isIntrinsicArray(module, value.callee.object) && !redefinedNames(module).has('from')) {
      return true;
    }
    if (ARRAY_RETURNING_METHODS.has(prop) && !redefinedNames(module).has(prop)) {
      return true;
    }
  }
  if (is.Identifier(value)) {
    const binding = module.referenceOf(value)?.binding;
    if (binding == null || binding.file !== module || binding.declarations.length !== 1 || seen.has(binding)) return false;
    seen.add(binding);
    const decl = binding.declarations[0]!;
    const declarator = module.parentOf(decl);
    if (!is.VariableDeclarator(declarator) || declarator.id !== decl || declarator.init === null) return false;
    if (!isProvenArray(module, declarator.init, seen)) return false;
    for (const ref of binding.references) {
      if (ref.node === decl || ref.inTypePosition || !ref.isWrite) continue;
      const parent = module.parentOf(ref.node);
      if (!is.AssignmentExpression(parent) || parent.left !== ref.node || parent.operator !== '=') return false;
      if (!isProvenArray(module, parent.right, seen)) return false;
    }
    return true;
  }
  return false;
}

export function mappingCall(module: Module, call: Call): MappingCall | null {
  const callee = call.callee;
  if (!is.MemberExpression(callee) || callee.computed || is.Super(callee.object) || !is.Identifier(callee.property)) return null;
  if (call.arguments.some((argument) => is.SpreadElement(argument))) return null;

  const name = callee.property.name;
  if (name === 'map' && call.arguments.length === 1) {
    return { form: 'map', items: callee.object, callback: call.arguments[0]! };
  }
  if (name === 'from' && call.arguments.length === 2 && isIntrinsicArray(module, callee.object)
    && !redefinedNames(module).has('from')) {
    const first = unwrap(call.arguments[0]!);
    const second = call.arguments[1]!;
    if (is.CallExpression(first) && !first.optional && first.arguments.length === 0
      && is.MemberExpression(first.callee) && !first.callee.computed && !first.callee.optional
      && is.Identifier(first.callee.property) && first.callee.property.name === 'entries'
      && !redefinedNames(module).has('entries')
      && isProvenArray(module, first.callee.object)
      && is.ArrowFunctionExpression(second) && second.params.length === 1
      && is.ArrayPattern(second.params[0]) && second.params[0].elements.length === 2) {
      const [indexEl, itemEl] = second.params[0].elements;
      if (indexEl !== null && itemEl !== null && is.Identifier(indexEl) && is.Identifier(itemEl)) {
        return {
          form: 'from',
          items: first.callee.object,
          callback: second,
          entries: { item: itemEl.name, index: indexEl.name, itemNode: itemEl, indexNode: indexEl },
        };
      }
    }
    return { form: 'from', items: call.arguments[0]!, callback: second };
  }
  return null;
}

/** `Array`, naming the host global: nothing declares it and nothing assigns it. */
function isIntrinsicArray(module: Module, node: Node): boolean {
  if (!is.Identifier(node) || node.name !== 'Array' || module.referenceOf(node)?.binding !== null) return false;
  return !module.references.some((reference) => reference.binding === null && reference.isWrite
    && is.Identifier(reference.node) && reference.node.name === 'Array');
}

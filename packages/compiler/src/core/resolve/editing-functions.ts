/** The language's own functions that edit the object they are given first, as `Object.assign(state, patch)` does. */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { memberKey, unwrap, type Module } from '../syntax';

type Call = Extract<Node, { type: 'CallExpression' }>;

const EDITING_FUNCTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  Object: new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']),
  Reflect: new Set(['set', 'defineProperty', 'deleteProperty', 'setPrototypeOf']),
};

export function editsFirstArgument(module: Module, call: Call): boolean {
  const callee = unwrap(call.callee);
  if (!is.MemberExpression(callee) || !is.Identifier(callee.object) || call.arguments.length === 0) return false;
  const key = memberKey(callee);
  return key !== null && module.referenceOf(callee.object)?.binding === null
    && Object.hasOwn(EDITING_FUNCTIONS, callee.object.name) && EDITING_FUNCTIONS[callee.object.name]!.has(key);
}

/**
 * The object that `call` is made only to edit: its first argument, where nothing takes the result. `Object.assign`
 * gives the object back, so `return Object.assign(state, patch)` reads it as well.
 */
export function onlyEdited(module: Module, call: Call): Node | null {
  return is.ExpressionStatement(module.parentOf(call)) && editsFirstArgument(module, call) ? call.arguments[0]! : null;
}

/**
 * Static immutable literal data proofs (`wiki/compiler/state-and-derived.md`).
 *
 * Recognizes unexported `const` bindings initialized to literal primitive arrays, literal
 * primitive records, or literal arrays of primitive records whose references never escape and
 * cannot be mutated. Shared between module-level shared planning (`features/state/shared-plan.ts`)
 * and component-local optimization (`optimize/inert-locals.ts`).
 */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../graph';
import { isWrittenGlobal } from '../resolve';
import { findAll, type Module } from '../syntax';
import { methodFact } from '../../optimize/method-facts';

type StaticShape = 'primitive-array' | 'primitive-record' | 'record-array';

function isPrimitiveLiteral(node: Node): boolean {
  if (is.Literal(node)) return !('regex' in node && node.regex != null);
  if (is.UnaryExpression(node) && (node.operator === '-' || node.operator === '+')
    && is.Literal(node.argument) && typeof node.argument.value === 'number') {
    return true;
  }
  return false;
}

function isPrimitiveRecordLiteral(node: Node): boolean {
  if (!is.ObjectExpression(node)) return false;
  for (const prop of node.properties) {
    if (!is.Property(prop) || prop.kind !== 'init' || prop.computed || prop.method) return false;
    if (!isPrimitiveLiteral(prop.value)) return false;
  }
  return true;
}

function staticShape(initializer: Node): StaticShape | null {
  if (is.ObjectExpression(initializer)) {
    return isPrimitiveRecordLiteral(initializer) ? 'primitive-record' : null;
  }
  if (!is.ArrayExpression(initializer)) return null;
  if (initializer.elements.length === 0) return 'primitive-array';
  let allPrimitive = true;
  let allRecord = true;
  for (const element of initializer.elements) {
    if (element === null || is.SpreadElement(element)) return null;
    if (!isPrimitiveLiteral(element)) allPrimitive = false;
    if (!isPrimitiveRecordLiteral(element)) allRecord = false;
    if (!allPrimitive && !allRecord) return null;
  }
  return allPrimitive ? 'primitive-array' : allRecord ? 'record-array' : null;
}

/** Whether `callback` is an inline function expression that cannot receive the array receiver parameter. */
function safeArrayCallback(callback: Node | undefined, maxSafeParams: number): callback is Extract<Node, { type: 'ArrowFunctionExpression' | 'FunctionExpression' }> {
  if (callback === undefined) return false;
  if (!is.ArrowFunctionExpression(callback) && !is.FunctionExpression(callback)) return false;
  if (callback.params.length > maxSafeParams) return false;
  if (callback.params.some((param) => is.RestElement(param))) return false;
  // A non-arrow `function` could access the extra array argument through `arguments`.
  if (is.FunctionExpression(callback) && callback.body !== null
    && findAll(callback.body, 'Identifier').some((id) => id.name === 'arguments')) {
    return false;
  }
  return true;
}

function isNonMutatingMemberParent(member: Node, module: Module): boolean {
  let current: Node = member;
  let gp = module.parentOf(current);
  while (gp !== null && (is.ParenthesizedExpression(gp) || is.TSNonNullExpression(gp) || is.TSAsExpression(gp))) {
    current = gp;
    gp = module.parentOf(current);
  }
  if (gp === null) return true;
  if (is.AssignmentExpression(gp) && gp.left === current) return false;
  if (is.UpdateExpression(gp)) return false;
  if (is.UnaryExpression(gp) && gp.operator === 'delete') return false;
  if (is.CallExpression(gp) && gp.callee === current) return false;
  if (is.NewExpression(gp) && gp.callee === current) return false;
  if (is.TaggedTemplateExpression(gp) && gp.tag === current) return false;
  if ((is.ForInStatement(gp) || is.ForOfStatement(gp)) && gp.left === current) return false;
  if (is.ArrayPattern(gp) || is.ObjectPattern(gp) || is.RestElement(gp) || is.AssignmentPattern(gp)) return false;
  if (is.Property(gp) && gp.value === current && is.ObjectPattern(module.parentOf(gp))) return false;
  return true;
}

function isArrayFromCall(node: Node, parent: Node | null, module: Module, safeArrayFrom: boolean): parent is Extract<Node, { type: 'CallExpression' }> {
  return safeArrayFrom && parent !== null && is.CallExpression(parent) && parent.arguments[0] === node
    && parent.arguments.length <= 2
    && !parent.arguments.some((arg) => is.SpreadElement(arg))
    && is.MemberExpression(parent.callee) && !parent.callee.computed
    && is.Identifier(parent.callee.object) && parent.callee.object.name === 'Array'
    && module.referenceOf(parent.callee.object)?.binding == null
    && is.Identifier(parent.callee.property) && parent.callee.property.name === 'from';
}

function unmutatedConstAlias(node: Node, module: Module): Binding | null {
  let current: Node = node;
  let parent = module.parentOf(current);
  while (parent !== null) {
    if (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent) || is.TSAsExpression(parent)) {
      current = parent;
      parent = module.parentOf(current);
      continue;
    }
    if (is.ConditionalExpression(parent) && (parent.consequent === current || parent.alternate === current)) {
      current = parent;
      parent = module.parentOf(current);
      continue;
    }
    if (is.LogicalExpression(parent) && (parent.operator === '??' || parent.operator === '||')
      && (parent.left === current || parent.right === current)) {
      current = parent;
      parent = module.parentOf(current);
      continue;
    }
    if (is.VariableDeclarator(parent) && parent.init === current && is.Identifier(parent.id)) {
      const decl = module.parentOf(parent);
      if (!is.VariableDeclaration(decl) || decl.kind !== 'const') return null;
      const binding = module.bindingOf(parent.id);
      if (binding === null || binding.declarations.length !== 1) return null;
      return binding;
    }
    return null;
  }
  return null;
}

function onlyReadOnlyRecord(binding: Binding, module: Module, seen: Set<Binding>): boolean {
  if (seen.has(binding)) return false;
  seen.add(binding);
  const decl = binding.declarations[0];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.node === decl) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    if (is.MemberExpression(parent) && parent.object === reference.node) {
      if (!isNonMutatingMemberParent(parent, module)) return false;
      continue;
    }
    if ((is.ConditionalExpression(parent) || is.IfStatement(parent)) && parent.test === reference.node) continue;
    if (is.UnaryExpression(parent) && (parent.operator === '!' || parent.operator === 'typeof')) continue;
    if (is.BinaryExpression(parent) && (parent.operator === '===' || parent.operator === '!=='
      || parent.operator === '==' || parent.operator === '!=')) continue;
    if (is.LogicalExpression(parent) && parent.operator === '&&' && parent.left === reference.node) continue;
    return false;
  }
  return true;
}

function onlyReadOnlyPrimitiveArray(
  binding: Binding,
  module: Module,
  safeArrayFrom: boolean,
  seen: Set<Binding>,
  depth: number,
): boolean {
  if (seen.has(binding)) return false;
  seen.add(binding);
  const decl = binding.declarations[0];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.node === decl) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    if (is.ForOfStatement(parent) && parent.right === reference.node) continue;
    if (isArrayFromCall(reference.node, parent, module, safeArrayFrom)) continue;
    if (is.MemberExpression(parent) && parent.object === reference.node) {
      const gp = module.parentOf(parent);
      if (!parent.computed) {
        if (!is.Identifier(parent.property)) return false;
        const prop = parent.property.name;
        if (prop === 'length') {
          if (!isNonMutatingMemberParent(parent, module)) return false;
          continue;
        }
        if (is.CallExpression(gp) && gp.callee === parent) {
          const fact = methodFact(prop);
          if (fact !== undefined && fact.array === true && fact.kind !== 'edit') {
            if (fact.callback === -1) continue;
            if (fact.maxSafeParams !== undefined && gp.arguments.length <= 2
              && !gp.arguments.some((arg) => is.SpreadElement(arg))
              && safeArrayCallback(gp.arguments[fact.callback], fact.maxSafeParams)) {
              continue;
            }
          }
        }
        return false;
      }
      if (!isNonMutatingMemberParent(parent, module)) return false;
      continue;
    }
    if (depth < 2) {
      const alias = unmutatedConstAlias(reference.node, module);
      if (alias !== null && onlyReadOnlyPrimitiveArray(alias, module, safeArrayFrom, seen, depth + 1)) {
        continue;
      }
    }
    return false;
  }
  return true;
}

function readOnlyParamPattern(param: Node | undefined, module: Module, seen: Set<Binding>, unpackPair: boolean): boolean {
  if (param === undefined) return true;
  if (unpackPair) {
    if (!is.ArrayPattern(param) || param.elements.length > 2) return false;
    const item = param.elements[1];
    if (item === null || item === undefined) return true;
    if (!is.Identifier(item)) return false;
    const binding = module.bindingOf(item);
    return binding !== null && onlyReadOnlyRecord(binding, module, seen);
  }
  if (!is.Identifier(param)) return false;
  const binding = module.bindingOf(param);
  return binding !== null && onlyReadOnlyRecord(binding, module, seen);
}

function onlyReadOnlyRecordArray(
  binding: Binding,
  module: Module,
  safeArrayFrom: boolean,
  seen: Set<Binding>,
): boolean {
  if (seen.has(binding)) return false;
  seen.add(binding);
  const decl = binding.declarations[0];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.node === decl) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    // `for (const item of arr)` where `item` only reads primitive fields.
    if (is.ForOfStatement(parent) && parent.right === reference.node) {
      if (!is.VariableDeclaration(parent.left) || parent.left.declarations.length !== 1) return false;
      const id = parent.left.declarations[0]!.id;
      if (!is.Identifier(id)) return false;
      const itemBinding = module.bindingOf(id);
      if (itemBinding === null || !onlyReadOnlyRecord(itemBinding, module, seen)) return false;
      continue;
    }
    // `Array.from(arr, (item, i) => ...)` (including `.auwla` lowered `for..of`).
    if (isArrayFromCall(reference.node, parent, module, safeArrayFrom)) {
      if (parent.arguments.length !== 2) return false;
      const cb = parent.arguments[1];
      if (!safeArrayCallback(cb, 2) || !readOnlyParamPattern(cb.params[0], module, seen, false)) return false;
      continue;
    }
    if (!is.MemberExpression(parent) || parent.object !== reference.node) return false;
    const gp = module.parentOf(parent);
    if (!parent.computed) {
      if (!is.Identifier(parent.property)) return false;
      const prop = parent.property.name;
      if (prop === 'length') {
        if (!isNonMutatingMemberParent(parent, module)) return false;
        continue;
      }
      if (is.CallExpression(gp) && gp.callee === parent) {
        if (prop === 'entries' && gp.arguments.length === 0) {
          const ggp = module.parentOf(gp);
          if (is.ForOfStatement(ggp) && ggp.right === gp
            && is.VariableDeclaration(ggp.left) && ggp.left.declarations.length === 1
            && readOnlyParamPattern(ggp.left.declarations[0]!.id, module, seen, true)) {
            continue;
          }
          if (isArrayFromCall(gp, ggp, module, safeArrayFrom) && ggp.arguments.length === 2
            && safeArrayCallback(ggp.arguments[1], 2)
            && readOnlyParamPattern(ggp.arguments[1].params[0], module, seen, true)) {
            continue;
          }
          return false;
        }
        const fact = methodFact(prop);
        const cb = fact !== undefined && fact.callback >= 0 ? gp.arguments[fact.callback] : undefined;
        if (fact !== undefined && fact.array === true && fact.kind !== 'edit'
          && fact.exposesElement !== true
          && fact.maxSafeParams !== undefined && fact.elementParam !== undefined
          && gp.arguments.length <= 2
          && !gp.arguments.some((arg) => is.SpreadElement(arg))
          && safeArrayCallback(cb, fact.maxSafeParams)
          && readOnlyParamPattern(cb.params[fact.elementParam], module, seen, false)) {
          continue;
        }
      }
      return false;
    }
    // Computed index read `arr[i]`: element must only be read via non-mutating property access,
    // either inline (`arr[i].name`) or through a local `const` binding (`const p = arr[i]`).
    if (!isNonMutatingMemberParent(parent, module)) return false;
    if (is.MemberExpression(gp) && gp.object === parent && isNonMutatingMemberParent(gp, module)) {
      continue;
    }
    const alias = unmutatedConstAlias(parent, module);
    if (alias !== null && onlyReadOnlyRecord(alias, module, seen)) {
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Whether `node` is an unexported `const` initialized to a literal primitive array, primitive
 * record, or array of primitive records whose references never escape and cannot be mutated.
 */
export function isImmutableStaticData(
  node: BindingNode,
  module: Module,
  graph: SemanticGraph,
  exportedBindings?: ReadonlySet<Binding>,
  namespaceBindings?: ReadonlySet<Binding>,
): boolean {
  if ((node.kind !== 'Constant' && node.kind !== 'State') || node.initial === null) return false;
  if (node.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update')) return false;
  if (exportedBindings?.has(node.binding) || namespaceBindings?.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const { initializer, builders } = node.initial;
  if (initializer === null || builders.length > 0) return false;
  const shape = staticShape(initializer);
  if (shape === null) return false;
  const safeArrayFrom = !isWrittenGlobal(graph.resolved.globals, 'Array');
  const seen = new Set<Binding>();
  if (shape === 'primitive-record') return onlyReadOnlyRecord(node.binding, module, seen);
  if (shape === 'primitive-array') return onlyReadOnlyPrimitiveArray(node.binding, module, safeArrayFrom, seen, 0);
  return onlyReadOnlyRecordArray(node.binding, module, safeArrayFrom, seen);
}

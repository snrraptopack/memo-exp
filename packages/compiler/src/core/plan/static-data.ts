/**
 * Static immutable literal data proofs (`wiki/compiler/state-and-derived.md`).
 *
 * Recognizes unexported `const` bindings initialized to literal primitive arrays, literal
 * primitive records, or literal arrays of primitive records whose references never escape and
 * cannot be mutated. Shared between module-level shared planning (`features/state/shared-plan.ts`)
 * and component-local optimization (`optimize/inert-locals.ts`).
 */
import type { Binding, Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../graph';
import { isWrittenGlobal, namespaceModule, openNamespaces } from '../resolve';
import { findAll, type Module } from '../syntax';
import { methodFact } from '../../optimize/method-facts';
import { unwrap } from './jsx';
import { storageOwner } from './storage';

export type StaticShape = 'primitive-array' | 'primitive-record' | 'record-array' | 'intl-formatter';

const INTL_FORMATTERS = new Set([
  'Collator', 'DateTimeFormat', 'DisplayNames', 'DurationFormat',
  'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'Segmenter',
]);

const INTL_READ_METHODS = new Set([
  'compare', 'format', 'formatRange', 'formatRangeToParts', 'formatToParts',
  'of', 'resolvedOptions', 'select', 'selectRange', 'segment',
]);

/** `Intl` formatter methods that always return a primitive string. */
const INTL_STRING_METHODS = new Set(['format', 'formatRange', 'select', 'selectRange']);

/** Whether `expr` is a string-returning method call on an unmutated static `Intl` formatter. */
export function isStaticIntlStringCall(
  expr: Node,
  module: Module,
  graph: SemanticGraph,
  redefined: ReadonlySet<string>,
): boolean {
  const value = unwrap(expr as Expression);
  if (!is.CallExpression(value) || value.optional) return false;
  if (!is.MemberExpression(value.callee) || value.callee.computed || !is.Identifier(value.callee.property)) return false;
  const method = value.callee.property.name;
  if (!INTL_STRING_METHODS.has(method) || redefined.has(method)) return false;
  if (isWrittenGlobal(graph.resolved.globals, 'Intl')) return false;
  const obj = unwrap(value.callee.object);
  if (!is.Identifier(obj)) return false;
  const binding = module.referenceOf(obj)?.binding;
  if (binding == null) return false;
  return moduleStaticData(graph).get(binding)?.shape === 'intl-formatter';
}

export interface StaticDataInfo {
  readonly shape: StaticShape;
  /** True for `'primitive-array'` when every element is a string or number literal (safe for direct `.data =`). */
  readonly allDirect?: boolean;
  /** Property names present on every record with a primitive literal value (for records/record-arrays). */
  readonly primitiveFields?: ReadonlySet<string>;
  /** Property names present on every record with a string or number literal value (safe for direct `.data =`). */
  readonly directFields?: ReadonlySet<string>;
}

const RESERVED_OBJECT_KEYS = new Set(['constructor', 'prototype', '__proto__']);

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

function isIntlFormatterLiteral(node: Node, module: Module, safeIntl: boolean): boolean {
  if (!safeIntl || !is.NewExpression(node)) return false;
  if (!is.MemberExpression(node.callee) || node.callee.computed) return false;
  if (!is.Identifier(node.callee.object) || node.callee.object.name !== 'Intl'
    || module.referenceOf(node.callee.object)?.binding != null) return false;
  if (!is.Identifier(node.callee.property) || !INTL_FORMATTERS.has(node.callee.property.name)) return false;
  return node.arguments.every((arg) => !is.SpreadElement(arg)
    && (isPrimitiveLiteral(arg) || isPrimitiveRecordLiteral(arg)));
}

function staticShape(initializer: Node, module?: Module, safeIntl = false): StaticShape | null {
  if (module !== undefined && isIntlFormatterLiteral(initializer, module, safeIntl)) {
    return 'intl-formatter';
  }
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

function extractRecordFields(records: readonly Extract<Node, { type: 'ObjectExpression' }>[]): {
  readonly primitiveFields: ReadonlySet<string>;
  readonly directFields: ReadonlySet<string>;
} {
  if (records.length === 0) return { primitiveFields: new Set(), directFields: new Set() };
  let primIntersection: Set<string> | null = null;
  let directIntersection: Set<string> | null = null;
  for (const obj of records) {
    const prim = new Set<string>();
    const direct = new Set<string>();
    for (const prop of obj.properties) {
      if (!is.Property(prop) || prop.kind !== 'init' || prop.computed || prop.method) continue;
      const key = is.Identifier(prop.key) ? prop.key.name : is.Literal(prop.key) && typeof prop.key.value === 'string' ? prop.key.value : null;
      if (key === null || RESERVED_OBJECT_KEYS.has(key)) continue;
      prim.add(key);
      if (is.Literal(prop.value) && (typeof prop.value.value === 'string' || typeof prop.value.value === 'number')
        && !('regex' in prop.value && prop.value.regex != null)) {
        direct.add(key);
      } else if (is.UnaryExpression(prop.value) && (prop.value.operator === '-' || prop.value.operator === '+')
        && is.Literal(prop.value.argument) && typeof prop.value.argument.value === 'number') {
        direct.add(key);
      }
    }
    primIntersection = primIntersection === null ? prim : new Set([...primIntersection].filter((k: string) => prim.has(k)));
    directIntersection = directIntersection === null ? direct : new Set([...directIntersection].filter((k: string) => direct.has(k)));
  }
  return { primitiveFields: primIntersection ?? new Set(), directFields: directIntersection ?? new Set() };
}

function isDirectLiteral(node: Node): boolean {
  if (is.Literal(node)) {
    return (typeof node.value === 'string' || typeof node.value === 'number')
      && !('regex' in node && node.regex != null);
  }
  return is.UnaryExpression(node) && (node.operator === '-' || node.operator === '+')
    && is.Literal(node.argument) && typeof node.argument.value === 'number';
}

function onlyReadOnlyIntlFormatter(binding: Binding, module: Module): boolean {
  const decl = binding.declarations[0];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.node === decl) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    if (!is.MemberExpression(parent) || parent.object !== reference.node || parent.computed) return false;
    if (!is.Identifier(parent.property) || !INTL_READ_METHODS.has(parent.property.name)) return false;
    const gp = module.parentOf(parent);
    if (!is.CallExpression(gp) || gp.callee !== parent) return false;
  }
  return true;
}

function staticDataInfo(initializer: Node, module?: Module, safeIntl = false): StaticDataInfo | null {
  const shape = staticShape(initializer, module, safeIntl);
  if (shape === null) return null;
  if (shape === 'primitive-array' && is.ArrayExpression(initializer)) {
    const allDirect = initializer.elements.every((el) => el !== null && isDirectLiteral(el));
    return { shape, allDirect };
  }
  if (shape === 'primitive-record' && is.ObjectExpression(initializer)) {
    return { shape, ...extractRecordFields([initializer]) };
  }
  if (shape === 'record-array' && is.ArrayExpression(initializer)) {
    const records = initializer.elements.filter((el): el is Extract<Node, { type: 'ObjectExpression' }> => el !== null && is.ObjectExpression(el));
    return { shape, ...extractRecordFields(records) };
  }
  return { shape };
}

const staticDataCache = new WeakMap<SemanticGraph, ReadonlyMap<Binding, StaticDataInfo>>();

/** Cached map of unexported module-level immutable static data bindings in `graph`. */
export function moduleStaticData(graph: SemanticGraph): ReadonlyMap<Binding, StaticDataInfo> {
  const cached = staticDataCache.get(graph);
  if (cached !== undefined) return cached;

  const map = new Map<Binding, StaticDataInfo>();
  const namespaces = new Set(openNamespaces(graph.resolved));
  const namespaceBindings = new Set<Binding>();
  for (const entry of graph.resolved.modules) {
    for (const binding of entry.module.bindings) {
      const ns = namespaceModule(binding);
      if (ns !== null) namespaces.add(ns);
    }
  }
  for (const namespace of namespaces) {
    for (const name of namespace.exportedNames()) {
      const definition = namespace.resolveExport(name)?.binding;
      if (definition != null) namespaceBindings.add(definition);
    }
  }
  for (const entry of graph.resolved.modules) {
    const exportedBindings = new Set<Binding>();
    for (const name of entry.module.exportedNames()) {
      const definition = entry.module.resolveExport(name)?.binding;
      if (definition != null) exportedBindings.add(definition);
    }
    const dynamicScope = findAll(entry.module.program, 'WithStatement').length > 0
      || findAll(entry.module.program, 'CallExpression').some((call) => is.Identifier(call.callee) && call.callee.name === 'eval');
    if (dynamicScope) continue;
    for (const binding of entry.module.bindings) {
      const node = graph.bindings.get(binding);
      if (node === undefined || storageOwner(node) !== null) continue;
      if (!isImmutableStaticData(node, entry.module, graph, exportedBindings, namespaceBindings)) continue;
      const safeIntl = !isWrittenGlobal(graph.resolved.globals, 'Intl');
      const info = staticDataInfo(node.initial!.initializer!, entry.module, safeIntl);
      if (info !== null) map.set(binding, info);
    }
  }
  staticDataCache.set(graph, map);
  return map;
}

/**
 * Resolve whether `binding` holds a plain primitive-record from immutable static data:
 * either directly (`const paths = { ... }`), via iteration (`for..of` / `entries()` / `.map()`),
 * or via a `const item = arr[i]` lookup on a static record array.
 */
export function staticRecordOf(
  binding: Binding,
  module: Module,
  graph: SemanticGraph,
): { readonly info: StaticDataInfo; readonly guaranteedElement: boolean } | null {
  const staticMap = moduleStaticData(graph);
  const direct = staticMap.get(binding);
  if (direct !== undefined && direct.shape === 'primitive-record') {
    return { info: direct, guaranteedElement: true };
  }
  if (binding.declarations.length !== 1) return null;
  const decl = binding.declarations[0]!;
  const parent = module.parentOf(decl);

  // `const project = projects[selected]` (or `projects[selected] ?? projects[0]`).
  if (is.VariableDeclarator(parent) && parent.id === decl && parent.init !== null) {
    const declaration = module.parentOf(parent);
    if (is.VariableDeclaration(declaration) && declaration.kind === 'const') {
      const init = unwrap(parent.init);
      if (is.MemberExpression(init) && init.computed && is.Identifier(init.object)) {
        const arrBinding = module.referenceOf(init.object)?.binding;
        const arrInfo = arrBinding == null ? undefined : staticMap.get(arrBinding);
        if (arrInfo !== undefined && arrInfo.shape === 'record-array') {
          return { info: arrInfo, guaranteedElement: false };
        }
      }
    }
  }

  // `Array.from(projects.entries(), ([i, item]) => ...)` or `for (const [i, item] of projects.entries())`.
  if (is.ArrayPattern(parent) && parent.elements[1] === decl) {
    const gp = module.parentOf(parent);
    let entriesCall: Node | null = null;
    if (is.ArrowFunctionExpression(gp) || is.FunctionExpression(gp)) {
      const call = module.parentOf(gp);
      if (is.CallExpression(call) && call.arguments[1] === gp) entriesCall = call.arguments[0] ?? null;
    } else if (is.VariableDeclarator(gp) && gp.id === parent) {
      const declNode = module.parentOf(gp);
      const loop = declNode === null ? null : module.parentOf(declNode);
      if (is.ForOfStatement(loop) && loop.left === declNode) entriesCall = loop.right;
    }
    if (entriesCall !== null && is.CallExpression(entriesCall)
      && is.MemberExpression(entriesCall.callee) && !entriesCall.callee.computed
      && is.Identifier(entriesCall.callee.property) && entriesCall.callee.property.name === 'entries'
      && is.Identifier(entriesCall.callee.object)) {
      const arrBinding = module.referenceOf(entriesCall.callee.object)?.binding;
      const arrInfo = arrBinding == null ? undefined : staticMap.get(arrBinding);
      if (arrInfo !== undefined && arrInfo.shape === 'record-array') {
        return { info: arrInfo, guaranteedElement: true };
      }
    }
  }

  // `Array.from(projects, (item) => ...)` or `projects.map((item) => ...)`.
  if (is.ArrowFunctionExpression(parent) || is.FunctionExpression(parent)) {
    const call = module.parentOf(parent);
    if (is.CallExpression(call)) {
      let arrNode: Node | null = null;
      if (call.arguments[1] === parent && parent.params[0] === decl) {
        arrNode = call.arguments[0] ?? null;
      } else if (call.arguments[0] === parent && is.MemberExpression(call.callee) && !call.callee.computed
        && is.Identifier(call.callee.property)) {
        const fact = methodFact(call.callee.property.name);
        if (fact !== undefined && fact.array === true && fact.elementParam !== undefined
          && parent.params[fact.elementParam] === decl) {
          arrNode = call.callee.object;
        }
      }
      if (arrNode !== null && is.Identifier(arrNode)) {
        const arrBinding = module.referenceOf(arrNode)?.binding;
        const arrInfo = arrBinding == null ? undefined : staticMap.get(arrBinding);
        if (arrInfo !== undefined && arrInfo.shape === 'record-array') {
          return { info: arrInfo, guaranteedElement: true };
        }
      }
    }
  }

  return null;
}

/** Resolve whether `arrNode` is an immutable static `'primitive-array'` (module, local, or inline literal). */
function primitiveArrayInfo(arrNode: Node, module: Module, graph: SemanticGraph): StaticDataInfo | null {
  const unwrapped = unwrap(arrNode);
  if (is.ArrayExpression(unwrapped)) {
    const info = staticDataInfo(unwrapped);
    return info?.shape === 'primitive-array' ? info : null;
  }
  if (!is.Identifier(unwrapped)) return null;
  const binding = module.referenceOf(unwrapped)?.binding;
  if (binding == null) return null;
  const modInfo = moduleStaticData(graph).get(binding);
  if (modInfo !== undefined) return modInfo.shape === 'primitive-array' ? modInfo : null;
  const node = graph.bindings.get(binding);
  if (node !== undefined && storageOwner(node) !== null && isImmutableStaticData(node, module, graph)) {
    const info = staticDataInfo(node.initial!.initializer!);
    return info?.shape === 'primitive-array' ? info : null;
  }
  return null;
}

/**
 * Whether `expr` is an identifier bound to an element (or numeric index) of an immutable static
 * primitive array (`sections.map(s => ...)`, `Array.from(prompts.entries(), ([i, text]) => ...)`,
 * `['7D', '30D'].entries()`).
 */
export function staticPrimitiveElement(
  expr: Expression,
  module: Module,
  graph: SemanticGraph,
): { readonly primitive: boolean; readonly directText: boolean } | null {
  const value = unwrap(expr);
  if (!is.Identifier(value)) return null;
  const binding = module.referenceOf(value)?.binding;
  if (binding == null || binding.declarations.length !== 1) return null;
  const decl = binding.declarations[0]!;
  const parent = module.parentOf(decl);

  // `Array.from(arr.entries(), ([i, el]) => ...)` or `for (const [i, el] of arr.entries())`.
  if (is.ArrayPattern(parent) && (parent.elements[0] === decl || parent.elements[1] === decl)) {
    const isIndex = parent.elements[0] === decl;
    const gp = module.parentOf(parent);
    let entriesCall: Node | null = null;
    if (is.ArrowFunctionExpression(gp) || is.FunctionExpression(gp)) {
      const call = module.parentOf(gp);
      if (is.CallExpression(call) && call.arguments[1] === gp) entriesCall = call.arguments[0] ?? null;
    } else if (is.VariableDeclarator(gp) && gp.id === parent) {
      const declNode = module.parentOf(gp);
      const loop = declNode === null ? null : module.parentOf(declNode);
      if (is.ForOfStatement(loop) && loop.left === declNode) entriesCall = loop.right;
    }
    if (entriesCall !== null && is.CallExpression(entriesCall)
      && is.MemberExpression(entriesCall.callee) && !entriesCall.callee.computed
      && is.Identifier(entriesCall.callee.property) && entriesCall.callee.property.name === 'entries') {
      const info = primitiveArrayInfo(entriesCall.callee.object, module, graph);
      if (info !== null) {
        return { primitive: true, directText: isIndex || info.allDirect === true };
      }
    }
  }

  // `Array.from(arr, (el, i) => ...)` or `arr.map((el, i) => ...)`.
  if (is.ArrowFunctionExpression(parent) || is.FunctionExpression(parent)) {
    const call = module.parentOf(parent);
    if (is.CallExpression(call)) {
      let arrNode: Node | null = null;
      let isIndex = false;
      if (call.arguments[1] === parent && (parent.params[0] === decl || parent.params[1] === decl)) {
        arrNode = call.arguments[0] ?? null;
        isIndex = parent.params[1] === decl;
      } else if (call.arguments[0] === parent && is.MemberExpression(call.callee) && !call.callee.computed
        && is.Identifier(call.callee.property)) {
        const fact = methodFact(call.callee.property.name);
        if (fact !== undefined && fact.array === true && fact.elementParam !== undefined) {
          if (parent.params[fact.elementParam] === decl) arrNode = call.callee.object;
          else if (parent.params[fact.elementParam + 1] === decl) { arrNode = call.callee.object; isIndex = true; }
        }
      }
      if (arrNode !== null) {
        const info = primitiveArrayInfo(arrNode, module, graph);
        if (info !== null) {
          return { primitive: true, directText: isIndex || info.allDirect === true };
        }
      }
    }
  }

  return null;
}

/**
 * Whether `expr` is a getter-free static record field read (`paths.github`, `project.name`,
 * `item.category`) and whether its result is guaranteed primitive / direct text.
 */
export function staticFieldRead(
  expr: Expression,
  module: Module,
  graph: SemanticGraph,
): { readonly primitive: boolean; readonly directText: boolean; readonly getterFree: boolean } | null {
  const value = unwrap(expr);
  if (!is.MemberExpression(value)) return null;
  const obj = unwrap(value.object);
  if (!is.Identifier(obj)) return null;
  const binding = module.referenceOf(obj)?.binding;
  if (binding == null) return null;
  const record = staticRecordOf(binding, module, graph);
  if (record === null) return null;
  if (value.computed) {
    // Computed lookup on a static primitive record (`paths[name]`) runs no getter on the object,
    // though an unknown key like `'toString'` could read `Object.prototype`, so keep value general.
    return record.guaranteedElement ? { primitive: false, directText: false, getterFree: true } : null;
  }
  if (!is.Identifier(value.property)) return null;
  const prop = value.property.name;
  if (!record.info.primitiveFields?.has(prop)) return null;
  const isDirect = record.guaranteedElement && record.info.directFields?.has(prop) === true;
  return { primitive: true, directText: isDirect, getterFree: true };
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
  if ((node.kind !== 'Constant' && node.kind !== 'State' && node.kind !== 'Derived' && node.kind !== 'Opaque')
    || node.initial === null) return false;
  if (node.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update')) return false;
  if (exportedBindings?.has(node.binding) || namespaceBindings?.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const { initializer, builders } = node.initial;
  if (initializer === null || builders.length > 0) return false;
  const safeIntl = !isWrittenGlobal(graph.resolved.globals, 'Intl');
  const shape = staticShape(initializer, module, safeIntl);
  if (shape === null) return false;
  if ((node.kind === 'Derived' || node.kind === 'Opaque') && shape !== 'intl-formatter') return false;
  if (shape === 'intl-formatter') return onlyReadOnlyIntlFormatter(node.binding, module);
  const safeArrayFrom = !isWrittenGlobal(graph.resolved.globals, 'Array');
  const seen = new Set<Binding>();
  if (shape === 'primitive-record') return onlyReadOnlyRecord(node.binding, module, seen);
  if (shape === 'primitive-array') return onlyReadOnlyPrimitiveArray(node.binding, module, safeArrayFrom, seen, 0);
  return onlyReadOnlyRecordArray(node.binding, module, safeArrayFrom, seen);
}

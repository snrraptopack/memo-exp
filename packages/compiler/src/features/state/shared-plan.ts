/** Shared native bindings belong to a module or a particular factory invocation. */
import { b, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { isReactive, type BindingNode, type SemanticGraph } from '../../core/graph';
import { variableDeclaration } from '../../core/graph/inputs';
import { importedDefinition, isParameter, isWrittenGlobal, namespaceModule, openNamespaces, runnerOf } from '../../core/resolve';
import { lifecycleKind } from '../../core/resolve/ambient';
import type { SharedReadPlan } from '../../core/plan/model';
import { storageOwner } from '../../core/plan/storage';
import type { PlainFunctionValues } from '../../core/plan/plain-functions';
import { findAll, type Module } from '../../core/syntax';
import { primitiveConstants } from './primitive-constants';
import { reactivelyRead } from './reactive-reads';

export function planSharedReads(
  graph: SemanticGraph,
  components: ReadonlySet<Node>,
  plain: PlainFunctionValues,
  requestOwned?: ReadonlySet<BindingNode['binding']>,
): ReadonlyMap<BindingNode, SharedReadPlan> {
  const reads = new Map<BindingNode, SharedReadPlan>();
  const namespaceBindings = new Set<BindingNode['binding']>();
  const namespaces = new Set(openNamespaces(graph.resolved));
  const holdsPrimitive = primitiveConstants(graph);

  for (const entry of graph.resolved.modules) {
    for (const binding of entry.module.bindings) {
      const namespace = namespaceModule(binding);
      if (namespace !== null) namespaces.add(namespace);
    }
  }

  for (const namespace of namespaces) {
    for (const name of namespace.exportedNames()) {
      const definition = namespace.resolveExport(name)?.binding;
      if (definition != null) {
        namespaceBindings.add(definition);
      }
    }
  }

  // Read only at modules' top levels, which run once, a binding needs no one to follow it.
  const followed = reactivelyRead(graph, namespaceBindings);

  for (const entry of graph.resolved.modules) {
    // A reader is exported, so its name also avoids every name the module exports, including
    // those `export * from` forwards: a local export would hide the forwarded one.
    const taken = new Set([
      ...entry.module.bindings.map((binding) => binding.name),
      ...entry.module.references.map((reference) => reference.name),
      ...entry.module.exportedNames(),
    ]);
    const dynamicScope = findAll(entry.module.program, 'WithStatement').length > 0
      || findAll(entry.module.program, 'CallExpression').some((call) => is.Identifier(call.callee) && call.callee.name === 'eval');
    const exportedBindings = new Set<BindingNode['binding']>();
    for (const name of entry.module.exportedNames()) {
      const def = entry.module.resolveExport(name)?.binding;
      if (def != null) exportedBindings.add(def);
    }
    for (const binding of graph.bindings.values()) {
      if (binding.binding.file !== entry.module || importedDefinition(binding.binding) !== null) continue;
      const owned = requestOwned?.has(binding.binding) === true;
      // An importer must read the current request's copy even when the browser treats the
      // function as constant, such as when a write reaches its properties through an alias.
      if (!owned && plain.settled(binding)) continue;
      // A primitive nothing replaces cannot change, so nothing needs to follow it.
      if (holdsPrimitive(binding)) continue;
      // A private constant array of primitives read only by index or `.length`, or a private
      // constant function only ever called bare, cannot escape or observably mutate as a binding.
      if (!owned && !dynamicScope && (
        isImmutablePrimitiveArray(binding, entry.module, exportedBindings, namespaceBindings, graph)
        || isCalleeOnlyConstant(binding, entry.module, exportedBindings, namespaceBindings, graph)
      )) continue;
      if (!followed(binding)) continue;
      const owner = storageOwner(binding);
      if (owner !== null && (components.has(owner) || (!is.BlockStatement(owner) && (!is.Function(owner) || !is.BlockStatement(owner.body))))) continue;
      // A local declared inside an `$effect` callback or plain helper whose reading closures
      // never escape to any component render or reactive derivation needs no shared tracking.
      if (!owned && !dynamicScope && owner !== null && isNonEscapingFunctionLocal(binding, owner, entry.module, components)) continue;
      const declarator = variableDeclaration(binding.binding);
      if (declarator?.init !== null && declarator?.init !== undefined && components.has(declarator.init)) continue;
      const parent = entry.module.parentOf(binding.binding.declarations[0]!);
      // A parameter has no declaration of its own, and is state only once a later call
      // changes it: `function make(start) { return { set(v) { start = v; }, get: () => start }; }`.
      const laterParameter = isParameter(binding.binding) && owner !== null
        && binding.writes.some(({ site }) => site.runner !== binding.owner.runner);
      // A function with data on it, edited after it was set up (`run.calls++` in a handler).
      const editedFunction = is.FunctionDeclaration(parent)
        && (owned || binding.writes.some(({ site }) => site.runner !== binding.owner.runner));
      if (declarator === null && !is.Class(parent) && !laterParameter && !editedFunction) continue;
      if (owner !== null && !is.BlockStatement(owner) && !binding.binding.references.some((reference) => runnerOf(entry.module, reference.node) !== owner)) continue;
      // The same for a block in an ordinary function (`if (…) { const t = data[1]; … }`
      // in a handler): read only by the run that declared it, it is plain
      // JavaScript. A component's blocks keep versions; their locals feed markup.
      if (owner !== null && is.BlockStatement(owner)) {
        const runner = runnerOf(entry.module, owner);
        const sameRun = binding.binding.references.every((reference) => runnerOf(entry.module, reference.node) === runner);
        if (runner !== null && !components.has(runner) && sameRun) continue;
      }
      if (declarator !== null) {
        const declaration = entry.module.parentOf(declarator);
        let block = declaration === null ? null : entry.module.parentOf(declaration);
        if (is.ExportNamedDeclaration(block)) block = entry.module.parentOf(block);
        if (owner === null ? !is.Program(block) : block !== (is.BlockStatement(owner) ? owner : owner.body)) continue;
      }
      const base = `_read_${binding.binding.name}`;
      let name = base;
      for (let index = 2; taken.has(name); index++) name = `${base}${index}`;
      taken.add(name);

      let observer: string | undefined;
      if (owner === null && namespaceBindings.has(binding.binding)) {
        const base = `_observe_${binding.binding.name}`;
        observer = base;
        for (let index = 2; taken.has(observer); index++) {
          observer = `${base}${index}`;
        }
        taken.add(observer);
      }

      reads.set(binding, { binding, name, path: entry.path, observer });
    }
  }
  return reads;
}

export function sharedSetup(body: readonly Node[], planned: ReadonlySet<Node>): Statement[] {
  const setup: Statement[] = [];
  for (const node of body) {
    if (!is.ExportNamedDeclaration(node) || !is.VariableDeclaration(node.declaration)
      || !node.declaration.declarations.some((declaration) => planned.has(declaration))) {
      setup.push(node as Statement);
      continue;
    }
    setup.push(node.declaration);
    // Keep native live exports when memo storage is lowered from const to let.
    const names: Extract<Node, { type: 'Identifier' }>[] = [];
    const visit = (pattern: Node): void => {
      if (is.Identifier(pattern)) names.push(pattern);
      else if (is.ObjectPattern(pattern)) {
        for (const property of pattern.properties) visit(is.Property(property) ? property.value : property.argument);
      } else if (is.ArrayPattern(pattern)) {
        for (const element of pattern.elements) if (element !== null) visit(element);
      }
      else if (is.AssignmentPattern(pattern)) visit(pattern.left);
      else if (is.RestElement(pattern)) visit(pattern.argument);
    };
    for (const declaration of node.declaration.declarations) visit(declaration.id);
    setup.push(b.ExportNamedDeclaration({
      declaration: null, source: null, attributes: [], exportKind: 'value',
      specifiers: names.map((name) => b.ExportSpecifier({ local: name, exported: name, exportKind: 'value' })),
    }) as unknown as Statement);
  }
  return setup;
}

/** Non-mutating Array methods whose receiver reference does not escape when arguments don't expose it. */
const PURE_ARRAY_READ_METHODS = new Set([
  'at', 'concat', 'entries', 'includes', 'indexOf', 'join', 'keys', 'lastIndexOf',
  'slice', 'toReversed', 'values',
]);

/** Non-mutating Array higher-order methods whose 3rd callback parameter is the array itself. */
const PURE_ARRAY_CALLBACK_METHODS = new Set([
  'every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex',
  'flatMap', 'forEach', 'map', 'some',
]);

/** Non-mutating reduce methods whose 4th callback parameter is the array itself. */
const PURE_ARRAY_REDUCE_METHODS = new Set(['reduce', 'reduceRight']);

/** Whether `callback` is an inline function expression that cannot receive the array receiver parameter. */
function safeArrayCallback(callback: Node | undefined, maxSafeParams: number): boolean {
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

/**
 * Unexported `const` array literal of primitive literals whose reference never escapes and is only
 * read by index (`arr[i]`), `.length`, `for..of`, or non-mutating Array methods whose callbacks
 * cannot receive the array. No code can observe or perform a mutation on it, so it needs no
 * shared reader or mutation root.
 */
function isImmutablePrimitiveArray(
  node: BindingNode,
  module: Module,
  exportedBindings: ReadonlySet<BindingNode['binding']>,
  namespaceBindings: ReadonlySet<BindingNode['binding']>,
  graph: SemanticGraph,
): boolean {
  if ((node.kind !== 'Constant' && node.kind !== 'State') || node.initial === null) return false;
  if (exportedBindings.has(node.binding) || namespaceBindings.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const { initializer, builders } = node.initial;
  if (initializer === null || !is.ArrayExpression(initializer) || builders.length > 0) return false;
  for (const element of initializer.elements) {
    if (element === null || is.SpreadElement(element)) return false;
    if (is.Literal(element)) {
      if ('regex' in element && element.regex != null) return false;
      continue;
    }
    if (is.UnaryExpression(element) && (element.operator === '-' || element.operator === '+')
      && is.Literal(element.argument) && typeof element.argument.value === 'number') {
      continue;
    }
    return false;
  }
  const safeArrayFrom = !isWrittenGlobal(graph.resolved.globals, 'Array');
  for (const reference of node.binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    // `for (const item of arr)` reads elements without exposing the array reference.
    if (is.ForOfStatement(parent) && parent.right === reference.node) continue;
    // `Array.from(arr)` or `Array.from(arr, (item, index) => ...)` (as `.auwla` lowers `for..of`):
    // iterates `arr` and only passes `(element, index)` to the mapper, never the array itself.
    if (safeArrayFrom && is.CallExpression(parent) && parent.arguments[0] === reference.node
      && parent.arguments.length <= 2
      && !parent.arguments.some((arg) => is.SpreadElement(arg))
      && is.MemberExpression(parent.callee) && !parent.callee.computed
      && is.Identifier(parent.callee.object) && parent.callee.object.name === 'Array'
      && module.referenceOf(parent.callee.object)?.binding == null
      && is.Identifier(parent.callee.property) && parent.callee.property.name === 'from') {
      continue;
    }
    if (!is.MemberExpression(parent) || parent.object !== reference.node) return false;
    const gp = module.parentOf(parent);
    if (!parent.computed) {
      if (!is.Identifier(parent.property)) return false;
      const prop = parent.property.name;
      if (prop === 'length') {
        if (gp !== null && (
          (is.AssignmentExpression(gp) && gp.left === parent)
          || is.UpdateExpression(gp)
          || (is.UnaryExpression(gp) && gp.operator === 'delete')
          || (is.CallExpression(gp) && gp.callee === parent)
          || (is.NewExpression(gp) && gp.callee === parent)
          || (is.TaggedTemplateExpression(gp) && gp.tag === parent)
          || ((is.ForInStatement(gp) || is.ForOfStatement(gp)) && gp.left === parent)
          || is.ArrayPattern(gp) || is.ObjectPattern(gp) || is.RestElement(gp) || is.AssignmentPattern(gp)
        )) return false;
        continue;
      }
      // Pure method call `arr.slice(...)`, `arr.entries()`, `arr.map((x, i) => ...)`, etc.
      if (is.CallExpression(gp) && gp.callee === parent) {
        if (PURE_ARRAY_READ_METHODS.has(prop)) continue;
        if (PURE_ARRAY_CALLBACK_METHODS.has(prop) && gp.arguments.length <= 2
          && !gp.arguments.some((arg) => is.SpreadElement(arg))
          && safeArrayCallback(gp.arguments[0], 2)) {
          continue;
        }
        if (PURE_ARRAY_REDUCE_METHODS.has(prop) && gp.arguments.length <= 2
          && !gp.arguments.some((arg) => is.SpreadElement(arg))
          && safeArrayCallback(gp.arguments[0], 3)) {
          continue;
        }
      }
      return false;
    }
    if (gp !== null) {
      if (is.AssignmentExpression(gp) && gp.left === parent) return false;
      if (is.UpdateExpression(gp)) return false;
      if (is.UnaryExpression(gp) && gp.operator === 'delete') return false;
      if (is.CallExpression(gp) && gp.callee === parent) return false;
      if (is.NewExpression(gp) && gp.callee === parent) return false;
      if (is.TaggedTemplateExpression(gp) && gp.tag === parent) return false;
      if ((is.ForInStatement(gp) || is.ForOfStatement(gp)) && gp.left === parent) return false;
      if (is.ArrayPattern(gp) || is.ObjectPattern(gp) || is.RestElement(gp) || is.AssignmentPattern(gp)) return false;
    }
  }
  return true;
}

/**
 * Unexported `const` binding initialized by a compiled function/factory without reactive reads
 * or foreign imports, whose every reference is a bare `CallExpression` callee (`fn(...)`). In
 * strict ESM, its value cannot be reassigned and bare calls pass `this === undefined`, so its
 * binding identity never changes (any closure state inside the callee tracks itself independently).
 */
function isCalleeOnlyConstant(
  node: BindingNode,
  module: Module,
  exportedBindings: ReadonlySet<BindingNode['binding']>,
  namespaceBindings: ReadonlySet<BindingNode['binding']>,
  graph: SemanticGraph,
): boolean {
  if ((node.kind !== 'Constant' && node.kind !== 'State' && node.kind !== 'Derived') || node.initial === null || node.writes.length > 0) return false;
  if (exportedBindings.has(node.binding) || namespaceBindings.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  // Conservative: stay general if any module in the program imports uncompiled external packages.
  if (graph.resolved.modules.some((entry) => entry.module.imports.some(
    (imp) => !imp.typeOnly && imp.resolvedFile === null && !imp.specifier.startsWith('@auwla/'),
  ))) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  if (node.initial.initializer === null || node.initial.builders.length > 0) return false;
  // Initializer may only read non-reactive bindings or unmutated compiled function declarations.
  const staticRead = (target: BindingNode['reads'][number]['target']): boolean => {
    if (!isReactive(target)) return true;
    if (target.binding === null || target.writes.length > 0) return false;
    const decl = target.binding.declarations[0];
    return decl !== undefined && is.FunctionDeclaration(target.binding.file.parentOf(decl));
  };
  if (!node.reads.every((edge) => staticRead(edge.target))) return false;
  let seen = false;
  for (const reference of node.binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    seen = true;
    let current: Node = reference.node;
    let parent = module.parentOf(current);
    while (is.ParenthesizedExpression(parent)) {
      current = parent;
      parent = module.parentOf(current);
    }
    if (!is.CallExpression(parent) || parent.callee !== current) return false;
  }
  return seen;
}

/** Browser async/event/observer APIs whose callbacks run outside any reactive render turn. */
const ASYNC_EFFECT_CALLBACK_METHODS = new Set([
  'addEventListener', 'removeEventListener', 'then', 'catch', 'finally',
]);
const ASYNC_EFFECT_CALLBACK_GLOBALS = new Set([
  'setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'requestIdleCallback',
]);
const ASYNC_EFFECT_OBSERVER_CTORS = new Set([
  'IntersectionObserver', 'ResizeObserver', 'MutationObserver', 'PerformanceObserver',
]);
/** Synchronous Array iteration methods whose callback does not escape the enclosing call. */
const SYNC_ARRAY_CALLBACK_METHODS = new Set([
  'every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex',
  'flatMap', 'forEach', 'map', 'reduce', 'reduceRight', 'some', 'sort',
]);

function unwrapParens(node: Node, module: Module): Node {
  let current = node;
  while (true) {
    const parent = module.parentOf(current);
    if (!is.ParenthesizedExpression(parent)) return current;
    current = parent;
  }
}

function isEffectCallback(module: Module, fn: Node): boolean {
  const unwrapped = unwrapParens(fn, module);
  const parent = module.parentOf(unwrapped);
  return is.CallExpression(parent) && parent.arguments[0] === unwrapped && lifecycleKind(module, parent) === '$effect';
}

/** Whether `expr` is passed directly as a callback to a known non-escaping or effect-async API. */
function isSafeCallbackPosition(expr: Node, module: Module, enclosingFn: Node, inEffect: boolean): boolean {
  const unwrapped = unwrapParens(expr, module);
  const parent = module.parentOf(unwrapped);
  if (parent === null) return false;

  // Cleanup function returned directly from `$effect(() => () => teardown())`.
  if (inEffect && is.ReturnStatement(parent) && parent.argument === unwrapped
    && runnerOf(module, parent) === enclosingFn) {
    return true;
  }

  // Synchronous `.map(...)`, `.forEach(...)`, etc. called directly inside the helper.
  if (is.CallExpression(parent) && parent.arguments[0] === unwrapped) {
    if (is.MemberExpression(parent.callee) && !parent.callee.computed && is.Identifier(parent.callee.property)) {
      const prop = parent.callee.property.name;
      if (SYNC_ARRAY_CALLBACK_METHODS.has(prop)) return true;
      if (inEffect && ASYNC_EFFECT_CALLBACK_METHODS.has(prop)) return true;
    }
    if (inEffect && is.Identifier(parent.callee) && ASYNC_EFFECT_CALLBACK_GLOBALS.has(parent.callee.name)
      && module.referenceOf(parent.callee)?.binding == null) {
      return true;
    }
  }

  // `target.addEventListener('scroll', fn)` / `removeEventListener('scroll', fn)` (2nd argument).
  if (inEffect && is.CallExpression(parent) && parent.arguments[1] === unwrapped
    && is.MemberExpression(parent.callee) && !parent.callee.computed && is.Identifier(parent.callee.property)
    && (parent.callee.property.name === 'addEventListener' || parent.callee.property.name === 'removeEventListener')) {
    return true;
  }

  // `new IntersectionObserver(cb)` / `ResizeObserver` / `MutationObserver`.
  if (inEffect && is.NewExpression(parent) && parent.arguments[0] === unwrapped
    && is.Identifier(parent.callee) && ASYNC_EFFECT_OBSERVER_CTORS.has(parent.callee.name)
    && module.referenceOf(parent.callee)?.binding == null) {
    return true;
  }

  return false;
}

/** Whether a nested function declared or written inside `enclosingFn` stays non-escaping. */
function isNonEscapingClosure(closure: Node, module: Module, enclosingFn: Node, inEffect: boolean): boolean {
  // Anonymous or named expression passed directly into a safe callback or effect cleanup return.
  if (isSafeCallbackPosition(closure, module, enclosingFn, inEffect)) return true;

  // Named local function (`function f() {}` or `const f = () => {}`) whose every use stays safe.
  let binding = null;
  if (is.FunctionDeclaration(closure) && closure.id !== null) {
    binding = module.bindingOf(closure.id);
  } else if (is.FunctionExpression(closure) || is.ArrowFunctionExpression(closure)) {
    const unwrapped = unwrapParens(closure, module);
    const declarator = module.parentOf(unwrapped);
    const declaration = declarator === null ? null : module.parentOf(declarator);
    if (is.VariableDeclarator(declarator) && declarator.init === unwrapped && is.Identifier(declarator.id)
      && is.VariableDeclaration(declaration) && declaration.kind === 'const') {
      binding = module.bindingOf(declarator.id);
    }
  }
  if (binding === null) return false;

  for (const reference of binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    // Reference must stay within `enclosingFn`.
    if (!insideNode(reference.node, enclosingFn)) return false;
    const unwrapped = unwrapParens(reference.node, module);
    const parent = module.parentOf(unwrapped);
    // Direct call `f(...)` inside `enclosingFn` (or inside another non-escaping nested function).
    if (is.CallExpression(parent) && parent.callee === unwrapped) continue;
    if (isSafeCallbackPosition(unwrapped, module, enclosingFn, inEffect)) continue;
    return false;
  }
  return true;
}

function insideNode(node: Node, container: Node): boolean {
  return node.start >= container.start && node.end <= container.end;
}

/**
 * Local binding owned by a non-component function (such as an `$effect` callback or an ordinary
 * helper like `leafPoints()`) whose reading closures never escape to any component render, nested
 * `$effect`, or reactive derivation.
 */
function isNonEscapingFunctionLocal(
  binding: BindingNode,
  owner: Node,
  module: Module,
  components: ReadonlySet<Node>,
): boolean {
  const enclosingFn = is.Function(owner)
    ? owner
    : [...module.ancestors(owner)].find((ancestor) => is.Function(ancestor)) ?? null;
  if (enclosingFn === null || components.has(enclosingFn)) return false;

  // Conservative: stay general if `enclosingFn` defines a component or registers a nested `$effect`,
  // or if the module uses async source intrinsics (`$fetch` / `$read`) where effect suspension
  // relies on shared frame completion.
  for (const component of components) {
    if (component !== enclosingFn && insideNode(component, enclosingFn)) return false;
  }
  const hasNestedEffect = findAll(enclosingFn, 'CallExpression').some((call) => lifecycleKind(module, call) === '$effect');
  if (hasNestedEffect) return false;
  const usesAsyncSources = module.imports.some((imp) => !imp.typeOnly
    && (imp.specifier === '@auwla/data' || imp.specifier.startsWith('@auwla/data/')));
  if (usesAsyncSources) return false;

  const inEffect = isEffectCallback(module, enclosingFn);
  const checkedClosures = new Set<Node>();

  for (const reference of binding.binding.references) {
    if (reference.inTypePosition) continue;
    const runner = runnerOf(module, reference.node);
    if (runner === null || runner === enclosingFn) continue;
    if (!insideNode(runner, enclosingFn)) return false;

    // Walk up to the outermost nested function directly inside `enclosingFn`.
    let topInner: Node = runner;
    for (const ancestor of module.ancestors(runner)) {
      if (ancestor === enclosingFn) break;
      if (is.Function(ancestor)) topInner = ancestor;
    }
    if (checkedClosures.has(topInner)) continue;
    checkedClosures.add(topInner);
    if (!isNonEscapingClosure(topInner, module, enclosingFn, inEffect)) return false;
  }

  return true;
}

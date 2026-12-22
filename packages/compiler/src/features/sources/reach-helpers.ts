/** Pure syntactic and framework classifiers shared by `SourceReach` (`reach.ts`). */
import { walk, type Binding, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { enclosingFunction, type Module } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import { variableDeclaration } from '../../core/graph/inputs';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { frameworkPackage, importOf } from '../../core/resolve/exports';
import { lifecycleKind } from '../../core/resolve/ambient';

export type CallNode = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;

/**
 * Unshadowed ECMAScript and Web platform globals that are never Auwla `FetchResource` handles or
 * `WaitingSourceInputs` markers. Excluding them keeps `Date.now()`, `Math.max(...)`, `JSON.*`,
 * `console.*`, etc. from emitting redundant `readSourceValue(Date)` wrappers when `#unknown` is true.
 */
export const BUILTIN_GLOBALS = new Set([
  'undefined', 'NaN', 'Infinity',
  'Date', 'Math', 'JSON', 'Object', 'Array', 'Number', 'String', 'Boolean', 'BigInt', 'Symbol',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Intl', 'Reflect', 'Proxy',
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'URIError', 'ReferenceError', 'EvalError',
  'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView',
  'URL', 'URLSearchParams', 'Headers', 'Request', 'Response', 'FormData', 'Blob', 'File', 'FileReader',
  'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'ReadableStream', 'WritableStream', 'TransformStream',
  'console', 'crypto', 'performance', 'navigator', 'location', 'history', 'document', 'window', 'globalThis',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
  'fetch', 'structuredClone', 'atob', 'btoa', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite',
]);

/** Unshadowed global calls that never return a source handle or run a callback synchronously. */
const QUIET_GLOBAL_CALLS = new Set([
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'atob', 'btoa',
]);

/** Unshadowed static method namespaces whose calls never return a source handle. */
export const QUIET_STATIC_NAMESPACES = new Set(['Math', 'Date', 'console']);

/** Unshadowed constructors whose zero-argument `new C()` neither returns a source handle nor invokes user hooks. */
const QUIET_CONSTRUCTORS = new Set([
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'FormData', 'AbortController',
  'Headers', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'Error', 'TypeError', 'RangeError',
]);

/** Zero-argument static calls that neither return a source handle nor coerce any argument. */
const QUIET_ZERO_ARG_STATIC: Readonly<Record<string, ReadonlySet<string>>> = {
  Date: new Set(['now']),
  Math: new Set(['random']),
  performance: new Set(['now']),
  crypto: new Set(['randomUUID']),
};

const PURE_ROUTE_FIELDS = new Set([
  'href', 'pathname', 'search', 'hash', 'navigationType', 'matched', 'pending', 'signal', 'params', 'query',
]);
const PURE_ROUTE_MAPS = new Set(['params', 'query']);
const DEFERRED_TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask']);

function isPrimitiveOrFunction(node: Node): boolean {
  const inner = unwrap(node as Expression);
  return is.Literal(inner) || is.Function(inner) || (is.Identifier(inner) && inner.name === 'undefined');
}

/** Whether `call` can never return a source handle or `WaitingSourceInputs` marker. */
export function isNonSourceBuiltinCall(module: Module, call: CallNode): boolean {
  const callee = unwrap(call.callee as Expression);
  if (is.NewExpression(call)) {
    return is.Identifier(callee) && module.referenceOf(callee)?.binding == null && QUIET_CONSTRUCTORS.has(callee.name);
  }
  if (is.Identifier(callee)) {
    return module.referenceOf(callee)?.binding == null && QUIET_GLOBAL_CALLS.has(callee.name);
  }
  if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object)) {
    if (module.referenceOf(callee.object)?.binding != null) return false;
    if (QUIET_STATIC_NAMESPACES.has(callee.object.name)) return true;
    const methods = QUIET_ZERO_ARG_STATIC[callee.object.name];
    return methods !== undefined && is.Identifier(callee.property) && methods.has(callee.property.name);
  }
  return false;
}

/**
 * Whether `call` can never synchronously invoke an escaped waiting function (via callbacks,
 * iterators, getters, or `valueOf`/`toString` coercion) when `#unknownWaits` is true.
 */
export function isQuietBuiltinCall(module: Module, call: CallNode): boolean {
  const callee = unwrap(call.callee as Expression);
  if (is.NewExpression(call)) {
    return is.Identifier(callee) && module.referenceOf(callee)?.binding == null
      && QUIET_CONSTRUCTORS.has(callee.name) && call.arguments.length === 0;
  }
  if (is.Identifier(callee)) {
    if (module.referenceOf(callee)?.binding != null || !QUIET_GLOBAL_CALLS.has(callee.name)) {
      return false;
    }
    return call.arguments.every((argument) => !is.SpreadElement(argument) && isPrimitiveOrFunction(argument));
  }
  if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object) && is.Identifier(callee.property)) {
    if (module.referenceOf(callee.object)?.binding != null) return false;
    const zeroArg = QUIET_ZERO_ARG_STATIC[callee.object.name];
    if (zeroArg !== undefined && zeroArg.has(callee.property.name) && call.arguments.length === 0) {
      return true;
    }
    if (QUIET_STATIC_NAMESPACES.has(callee.object.name)) {
      return call.arguments.every((argument) => !is.SpreadElement(argument) && isPrimitiveOrFunction(argument));
    }
  }
  return false;
}

/** Static property read on an unshadowed built-in namespace (`Date.now`, `Math.PI`, `import.meta.env`) or pure `@auwla/router` `route` field. */
export function isQuietStaticMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  if (fromImportMeta(member) || fromPureRouteMember(module, member)) {
    return true;
  }
  if (member.computed || !is.Identifier(member.object) || module.referenceOf(member.object)?.binding != null) {
    return false;
  }
  return QUIET_STATIC_NAMESPACES.has(member.object.name) || member.object.name in QUIET_ZERO_ARG_STATIC;
}

/** `import.meta.…`: a property chain read from the module's own `import.meta`. */
export function fromImportMeta(member: Node): boolean {
  let object: Node = member;
  while (is.MemberExpression(object)) object = unwrap(object.object as Expression);
  return is.MetaProperty(object) && object.meta.name === 'import';
}

function isRouterRouteBinding(module: Module, node: Node): boolean {
  const inner = unwrap(node as Expression);
  if (!is.Identifier(inner)) return false;
  const binding = module.referenceOf(inner)?.binding ?? null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly
    && (imported.specifier === '@auwla/router' || imported.specifier === '@auwla/router/internal')
    && imported.name === 'route';
}

export function fromPureRouteMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  const object = unwrap(member.object as Expression);
  if (!member.computed && is.Identifier(member.property) && isRouterRouteBinding(module, object)) {
    return PURE_ROUTE_FIELDS.has(member.property.name);
  }
  if (is.MemberExpression(object) && !object.computed && is.Identifier(object.property)
    && PURE_ROUTE_MAPS.has(object.property.name) && isRouterRouteBinding(module, object.object)) {
    return true;
  }
  return false;
}

/** Declared server-only modules that only other server-only modules import. */
export function backendModules(graph: SemanticGraph): Set<Module> {
  const backend = new Set(graph.resolved.modules.map(({ module }) => module).filter((module) => graph.resolved.serverOnly(module)));
  for (let changed = true; changed;) {
    changed = false;
    for (const { module } of graph.resolved.modules) {
      if (backend.has(module)) continue;
      for (const imported of module.imports) {
        const target = imported.resolvedFile;
        if (target !== null && backend.delete(target)) changed = true;
      }
    }
  }
  return backend;
}

/** Visible to code outside the graph under an exported name. */
export function exported(module: Module, binding: Binding): boolean {
  const declarator = variableDeclaration(binding);
  const declaration = declarator === null ? null : module.parentOf(declarator);

  if (declaration !== null && is.ExportNamedDeclaration(module.parentOf(declaration))) {
    return true;
  }

  return binding.references.some((reference) => {
    const parent = reference.file.parentOf(reference.node);
    return is.ExportSpecifier(parent) || is.ExportDefaultDeclaration(parent);
  });
}

export function contains(outer: Node, inner: Node): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

/** The property key `declaration` receives directly in a props pattern. */
export function propertyKey(pattern: Extract<Node, { type: 'ObjectPattern' }>, declaration: Node): string | null {
  for (const property of pattern.properties) {
    if (is.RestElement(property) || property.computed || !is.Identifier(property.key)) {
      continue;
    }

    const value = is.AssignmentPattern(property.value) ? property.value.left : property.value;

    if (value === declaration) {
      return property.key.name;
    }
  }

  return null;
}

/** Whether nothing in `module` can evaluate a value from unknown code. */
export function evaluatesNothingUnknown(module: Module): boolean {
  let nothing = true;

  walk(module.program, { enter: (node, context) => {
    if (is.CallExpression(node) || is.NewExpression(node) || is.MemberExpression(node)
      || is.TaggedTemplateExpression(node) || is.ThisExpression(node) || is.AwaitExpression(node)
      || is.YieldExpression(node) || is.ImportExpression(node)) {
      nothing = false;
      context.stop();
      return;
    }

    if (is.Identifier(node)) {
      const reference = module.referenceOf(node);
      const global = reference != null && reference.binding == null && !reference.inTypePosition
        && node.name !== 'undefined' && node.name !== 'NaN' && node.name !== 'Infinity';

      if (global) {
        nothing = false;
        context.stop();
      }
    }
  } });

  return nothing;
}

/** Framework packages: their exports are known and create sources only through `@auwla/data`. */
export function isFramework(specifier: string, runtimePath = '@auwla/runtime'): boolean {
  return specifier.startsWith('@auwla/') || specifier === runtimePath;
}

/** A route's lazy page loader generated by `routes/lower.ts`. */
export function isRouteModuleLoad(module: Module, load: Node): boolean {
  return tableLoader(module, load) !== null;
}

/** The loader `load` is the `import()` of, as `isRouteModuleLoad` describes it, or null. */
export function tableLoader(module: Module, load: Node): Extract<Node, { type: 'ArrowFunctionExpression' }> | null {
  if (!is.ImportExpression(load) || !is.Literal(load.source) || typeof load.source.value !== 'string') return null;
  const then = module.parentOf(load);
  if (!is.MemberExpression(then) || then.object !== load || then.computed || !is.Identifier(then.property) || then.property.name !== 'then') {
    return null;
  }
  const call = module.parentOf(then);
  if (!is.CallExpression(call) || call.callee !== then || call.arguments.length !== 1 || !selectsExport(module, call.arguments[0]!)) return null;
  const loader = module.parentOf(call);
  if (!is.ArrowFunctionExpression(loader) || loader.body !== call || loader.params.length !== 0 || loader.async) return null;
  const property = module.parentOf(loader);
  if (!keyedProperty(property, 'moduleLoader') || property.value !== loader) return null;
  const metadata = grandparent(module, property);
  if (!keyedProperty(metadata, 'metadata')) return null;
  const table = grandparent(module, metadata);
  const install = table === null ? null : module.parentOf(table);
  if (!is.ArrayExpression(table) || !is.CallExpression(install) || install.arguments[0] !== table || !is.Identifier(install.callee)) return null;
  const binding = module.referenceOf(install.callee)?.binding ?? null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported?.specifier === '@auwla/router/internal' && imported.name === 'installRouteTable' && !imported.typeOnly ? loader : null;
}

function selectsExport(module: Module, callback: Node): boolean {
  if (!is.ArrowFunctionExpression(callback) || callback.params.length !== 1 || !is.Identifier(callback.params[0]) || callback.async) return false;
  const list = callback.body;
  const body = is.ArrayExpression(list) && list.elements.length === 1 ? list.elements[0] : null;
  return body != null && is.MemberExpression(body) && body.computed && is.Literal(body.property) && typeof body.property.value === 'string'
    && is.Identifier(body.object) && module.referenceOf(body.object)?.binding === module.bindingOf(callback.params[0]);
}

function grandparent(module: Module, node: Node): Node | null {
  const parent = module.parentOf(node);
  return parent === null ? null : module.parentOf(parent);
}

function keyedProperty(node: Node | null, name: string): node is Extract<Node, { type: 'Property' }> {
  return node !== null && is.Property(node) && !node.computed && node.kind === 'init'
    && ((is.Identifier(node.key) && node.key.name === name) || (is.Literal(node.key) && node.key.value === name));
}

/** A method call on what a non-data framework call returned (`app.ssr(App)`, `app.get(path, handler)`). */
export function frameworkValueCall(module: Module, call: Node, runtimePath: string): boolean {
  if (!is.CallExpression(call)) return false;
  const callee = unwrap(call.callee as Expression);
  if (!is.MemberExpression(callee)) return false;
  const object = unwrap(callee.object as Expression);
  if (is.CallExpression(object)) return namesFramework(module, object.callee, runtimePath) || frameworkValueCall(module, object, runtimePath);
  const binding = is.Identifier(object) ? module.referenceOf(object)?.binding ?? null : null;
  const declarator = binding === null ? null : variableDeclaration(binding);
  if (declarator === null || !is.Identifier(declarator.id) || declarator.init === null) return false;
  const declaration = module.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const init = unwrap(declarator.init as Expression);
  return is.CallExpression(init) && (namesFramework(module, init.callee, runtimePath) || frameworkValueCall(module, init, runtimePath));
}

function namesFramework(module: Module, callee: Node, runtimePath: string): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly && isFramework(imported.specifier, runtimePath) && !isDataPackage(imported.specifier);
}

export function isDataPackage(specifier: string): boolean {
  return specifier === '@auwla/data' || specifier.startsWith('@auwla/data/');
}

export function isDataInternalCall(module: Module, callee: Node): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly && imported.specifier === '@auwla/data/internal';
}

/** A call to a framework export other than the data package's. */
export function frameworkImport(module: Module, callee: Node, runtimePath: string): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const specifier = binding === null ? null : frameworkPackage(binding, runtimePath);
  return specifier !== null && !specifier.startsWith('@auwla/data');
}

export function isArrayFrom(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = unwrap(call.callee as Expression);
  return is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object) && is.Identifier(callee.property)
    && callee.object.name === 'Array' && callee.property.name === 'from'
    && module.referenceOf(callee.object)?.binding == null;
}

export function isDeferredTimerCall(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = unwrap(call.callee as Expression);
  return is.Identifier(callee) && module.referenceOf(callee)?.binding == null && DEFERRED_TIMERS.has(callee.name);
}

/** Whether `returned` is a `return cleanup` directly inside an inline `$effect` or intrinsic `ref` callback. */
export function isEffectCleanupReturn(module: Module, returned: Extract<Node, { type: 'ReturnStatement' }>): boolean {
  const fn = enclosingFunction(module, returned);
  if (fn === null) {
    return false;
  }
  const parent = module.parentOf(fn);
  if (is.CallExpression(parent) && parent.arguments[0] === fn && lifecycleKind(module, parent) === '$effect') {
    return true;
  }
  if (is.JSXExpressionContainer(parent)) {
    const attribute = module.parentOf(parent);
    const opening = attribute === null ? null : module.parentOf(attribute);
    const element = opening === null ? null : module.parentOf(opening);
    return is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && attribute.name.name === 'ref'
      && is.JSXElement(element) && intrinsicTag(element) !== null;
  }
  return false;
}

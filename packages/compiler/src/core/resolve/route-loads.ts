/** The `import()` the compiler writes for a route's lazy page (`features/routes/lower.ts`). */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../syntax';
import { importOf } from './exports';

/**
 * A route's lazy page loader, as `routes/lower.ts` writes it in the table it hands
 * `installRouteTable` (`@auwla/router/internal`):
 * `moduleLoader: () => import("./Page.tsx").then((m) => [m["Page"]])`. The namespace is read only
 * for the export the router registers, so no value from it reaches authored code. Without this,
 * every app with a lazy route treated all values from unknown code as possible sources, and
 * readiness wrapped code like an event handler's `event.preventDefault()`, shipping it to the
 * browser for nothing.
 */
export function isRouteModuleLoad(module: Module, load: Node): boolean {
  return tableLoader(module, load) !== null;
}

/**
 * The loader `load` is the `import()` of, as `isRouteModuleLoad` describes it, or null. Only the
 * compiler's table: an app's own (`createRouteManifest([{ …, metadata: { moduleLoader } }])`)
 * runs as written, and its namespace may reach the app (review 2026-12-03: an inline manifest
 * left a fetched message blank, when the rule took any framework call's table).
 */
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
  let metadata = grandparent(module, property);
  // A route with several pages lists those after its first: `metadata: { …, also: [{ …, moduleLoader }] }`.
  if (is.ArrayExpression(metadata)) {
    const also = module.parentOf(metadata);
    metadata = keyedProperty(also, 'also') ? grandparent(module, also) : null;
  }
  if (!keyedProperty(metadata, 'metadata')) return null;
  const table = grandparent(module, metadata);
  const install = table === null ? null : module.parentOf(table);
  if (!is.ArrayExpression(table) || !is.CallExpression(install) || install.arguments[0] !== table || !is.Identifier(install.callee)) return null;
  const binding = module.referenceOf(install.callee)?.binding ?? null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported?.specifier === '@auwla/router/internal' && imported.name === 'installRouteTable' && !imported.typeOnly ? loader : null;
}

/** `(m) => [m["Page"]]`: a callback reading one export of the namespace it is given. */
function selectsExport(module: Module, callback: Node): boolean {
  if (!is.ArrowFunctionExpression(callback) || callback.params.length !== 1 || !is.Identifier(callback.params[0]) || callback.async) return false;
  const list = callback.body;
  const body = is.ArrayExpression(list) && list.elements.length === 1 ? list.elements[0] : null;
  return body != null && is.MemberExpression(body) && body.computed && is.Literal(body.property) && typeof body.property.value === 'string'
    && is.Identifier(body.object) && module.referenceOf(body.object)?.binding === module.bindingOf(callback.params[0]);
}

/** The parent of `node`'s parent: a property's, past the object holding it. */
function grandparent(module: Module, node: Node): Node | null {
  const parent = module.parentOf(node);
  return parent === null ? null : module.parentOf(parent);
}

function keyedProperty(node: Node | null, name: string): node is Extract<Node, { type: 'Property' }> {
  return node !== null && is.Property(node) && !node.computed && node.kind === 'init'
    && ((is.Identifier(node.key) && node.key.name === name) || (is.Literal(node.key) && node.key.value === name));
}

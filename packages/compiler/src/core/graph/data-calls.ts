/** Shared binding facts for data calls, used by source tracking and derivation. */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { unwrap } from '../plan/jsx';
import { importedDefinition, type Module } from '../resolve';
import { importOf } from '../resolve/exports';
import { isNamespaceImport } from '../syntax';
import { variableDeclaration } from './inputs';

interface ImportedValue {
  readonly specifier: string;
  /** Null denotes the package namespace. */
  readonly name: string | null;
}

/** Only immutable aliases identify a framework API. Other calls remain opaque. */
export function importedValue(module: Module, value: Node, seen = new Set<object>()): ImportedValue | null {
  value = unwrap(value);

  if (is.MemberExpression(value)) {
    const namespace = importedValue(module, value.object, seen);

    if (namespace?.name !== null) {
      return null;
    }

    const name = staticPropertyName(value.property, value.computed);
    return name === null ? null : { specifier: namespace.specifier, name };
  }

  if (!is.Identifier(value) && !is.JSXIdentifier(value)) {
    return null;
  }

  const binding = module.bindingOf(value);
  if (binding === null || seen.has(binding) || binding.references.some((reference) => reference.isWrite)) {
    return null;
  }

  seen.add(binding);

  const definition = importedDefinition(binding);
  if (definition !== null) {
    const name = definition.declarations[0];
    return name === undefined ? null : importedValue(definition.file, name, seen);
  }

  const imported = binding.file.imports.find((entry) => entry.local === binding && !entry.typeOnly);
  if (imported !== undefined) {
    if (imported.resolvedFile === null) {
      return { specifier: imported.specifier, name: isNamespaceImport(imported) ? null : imported.name };
    }

    if (imported.name !== null) {
      return exportedValue(imported.resolvedFile, imported.name, seen);
    }
  }

  const declaration = variableDeclaration(binding);
  if (declaration?.init == null || declaration.id !== binding.declarations[0]) {
    return null;
  }

  return importedValue(binding.file, declaration.init, seen);
}

/** External package re-exports have no definition binding for yuku to follow. */
function exportedValue(module: Module, name: string, seen: Set<object>): ImportedValue | null {
  const definition = module.resolveExport(name)?.binding;
  const declaration = definition?.declarations[0];

  if (definition != null && declaration !== undefined) {
    return importedValue(definition.file, declaration, seen);
  }

  const exported = module.exports.find((entry) => entry.name === name && entry.specifier !== null && !entry.typeOnly);
  if (exported === undefined || seen.has(exported)) {
    return null;
  }

  seen.add(exported);

  if (exported.resolvedFile !== null && exported.fromName !== null) {
    return exportedValue(exported.resolvedFile, exported.fromName, seen);
  }

  return { specifier: exported.specifier!, name: exported.fromName };
}

export function dataExport(module: Module, value: Node): string | null {
  const imported = importedValue(module, value);
  return imported?.specifier === '@auwla/data' ? imported.name : null;
}

type DataApi = '$fetch' | '$read' | '$track';

export function dataApi(module: Module, value: Node): DataApi | null {
  const name = dataExport(module, value);

  if (name === '$fetch' || name === '$read' || name === '$track') {
    return name;
  }

  return null;
}

/**
 * The data package's internal source creators, which a server function's facade calls
 * (`server/generate.ts`): `getBoard()` returns `createPageSource(…)`, a live function
 * `createStreamingSource(…)`. Before 2026-11-22 they counted as unknown code, so their sources
 * were seen only where something else had made every unknown value a possible source. Until
 * 2026-11-26 only reach knew them (`reach.ts`), not `SourceQueries`: a live read at module level
 * (`export const me = getMe()`) was not described as a module source, so the server made its
 * request once, when the module loaded, outside every request, and every server render failed.
 */
const INTERNAL_SOURCE_CREATORS = new Set([
  'createPageSource',
  'createServerPageSource',
  'createStreamingSource',
  'createServerStreamingSource',
]);

export function internalSourceCall(module: Module, callee: Node): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly && imported.specifier === '@auwla/data/internal'
    && imported.name !== null && INTERNAL_SOURCE_CREATORS.has(imported.name);
}

/** The callback passed to `$forms(save)` or `$forms({ schema, action: save })`. */
export function formAction(module: Module, position: Node, parent: Node | null): boolean {
  if (is.CallExpression(parent) && parent.arguments[0] === position) {
    return dataExport(module, parent.callee) === '$forms';
  }

  if (!is.Property(parent) || parent.value !== position || parent.computed
    || !is.Identifier(parent.key) || parent.key.name !== 'action') {
    return false;
  }

  const options = module.parentOf(parent);
  const call = options === null ? null : module.parentOf(options);
  return is.ObjectExpression(options) && is.CallExpression(call) && call.arguments[0] === options
    && dataExport(module, call.callee) === '$forms';
}

export function staticPropertyName(key: Node, computed: boolean): string | null {
  if (!computed && is.Identifier(key)) {
    return key.name;
  }

  if (is.StringLiteral(key)) {
    return key.value;
  }

  return null;
}

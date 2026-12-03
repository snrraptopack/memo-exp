/**
 * Import specifiers in output (`wiki/compiler/linking.md`, "Specifiers"). A specifier that is not
 * relative but that the caller's `resolveImport` maps to a compiled module (a path alias such as
 * `~/lib/x`, or an application's `#server-functions`) is printed as a relative path to that module.
 * The output then loads with no knowledge of how it was resolved, so a bundler or a runtime that
 * loads it needs no alias configuration of its own (`project.md`, `server.md`).
 *
 * An import from a pure barrel (`CompileModulesOptions.pureBarrels`) is printed as imports from
 * the modules that define its names. A bundler places whole modules in chunks, by the modules that
 * import them: through a barrel every route that imports one server function would load every
 * facade, and with a live one the live transport (`wiki/compiler/server.md`, "The barrel").
 */
import { b, type ImportDeclaration, type Node, type Program } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import { directoryOf, joinPath, relativeModule } from '../core/resolve/imports';
import type { CompileModulesOptions } from '../options';

/** Where a barrel's name is defined: the module, and the name it has there. */
export interface BarrelExport {
  readonly module: string;
  readonly name: string;
}

/** Each pure barrel's names, by the barrel's path. */
export type Barrels = ReadonlyMap<string, ReadonlyMap<string, BarrelExport>>;

export function resolveSpecifiers(
  tree: Node,
  path: string,
  known: ReadonlySet<string>,
  options: CompileModulesOptions,
  barrels: Barrels = new Map(),
): void {
  if (options.resolveImport === undefined) return;
  const nodes = findAll(tree, ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression']);
  const throughBarrels = new Map<ImportDeclaration, ReadonlyMap<string, BarrelExport>>();
  for (const node of nodes) {
    const source = (node as { source?: Node | null }).source;
    if (source == null || !is.Literal(source) || typeof source.value !== 'string') continue;
    const specifier = source.value;
    if (specifier.startsWith('.')) continue;
    const target = options.resolveImport(specifier, path);
    if (typeof target !== 'string' || !known.has(target)) continue;
    const relative = relativeModule(path, target, true);
    source.value = relative;
    source.raw = JSON.stringify(relative);
    const barrel = barrels.get(target);
    if (barrel !== undefined && is.ImportDeclaration(node)) throughBarrels.set(node, barrel);
  }
  if (throughBarrels.size > 0) {
    importPastBarrels(tree as Program, path, throughBarrels);
  }
}

/**
 * The names a pure barrel re-exports, read from its tree. Null when the module holds anything but
 * `export { … } from '…'` of values from compiled modules, so nothing is printed past it.
 */
export function barrelExports(tree: Program, path: string, known: ReadonlySet<string>): ReadonlyMap<string, BarrelExport> | null {
  const names = new Map<string, BarrelExport>();
  for (const statement of tree.body) {
    if (!is.ExportNamedDeclaration(statement) || statement.source == null || statement.exportKind === 'type') return null;
    const source = statement.source.value;
    if (typeof source !== 'string' || !source.startsWith('.')) return null;
    const module = joinPath(directoryOf(path), source);
    if (!known.has(module)) return null;
    for (const specifier of statement.specifiers) {
      if (specifier.exportKind === 'type') return null;
      names.set(nameOf(specifier.exported), { module, name: nameOf(specifier.local) });
    }
  }
  return names;
}

/**
 * Replaces each import from a barrel with one per module that defines what it imports, in the
 * order the names first appear. An import the rewrite can't keep exact stays as it was: a default,
 * a namespace, a type, or a name the barrel doesn't list.
 */
function importPastBarrels(tree: Program, path: string, barrels: ReadonlyMap<ImportDeclaration, ReadonlyMap<string, BarrelExport>>): void {
  tree.body = tree.body.flatMap((statement): Program['body'] => {
    if (!is.ImportDeclaration(statement)) return [statement];
    const barrel = barrels.get(statement);
    if (barrel === undefined || statement.importKind === 'type' || statement.specifiers.length === 0) return [statement];

    const byModule = new Map<string, ImportDeclaration['specifiers'][number][]>();
    for (const specifier of statement.specifiers) {
      if (!is.ImportSpecifier(specifier) || specifier.importKind === 'type') return [statement];
      const defined = barrel.get(nameOf(specifier.imported));
      if (defined === undefined) return [statement];
      const specifiers = byModule.get(defined.module) ?? [];
      // Renamed in the barrel (`export { a as b }`): imported by its own name, as the same local.
      specifiers.push(defined.name === nameOf(specifier.imported) ? specifier : { ...specifier, imported: b.Identifier({ name: defined.name }) });
      byModule.set(defined.module, specifiers);
    }

    return [...byModule].map(([module, specifiers]) => {
      const relative = relativeModule(path, module, true);
      return { ...statement, specifiers, source: { ...statement.source, value: relative, raw: JSON.stringify(relative) } };
    });
  });
}

/** `a` and `'a'` both name `a`. */
function nameOf(node: Node): string {
  return is.Identifier(node) ? node.name : String((node as { value: unknown }).value);
}

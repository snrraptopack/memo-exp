/** Value exports on the analyzer's linked graph, preserving native binding identity. */
import { BindingFlags, type Binding, type Export, type Import, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { isNamespaceImport, type Module } from '../syntax';

export type ValueExport =
  | { readonly kind: 'binding'; readonly binding: Binding; readonly identity: Binding }
  | { readonly kind: 'namespace'; readonly module: Module; readonly identity: Module }
  | { readonly kind: 'expression'; readonly exported: Export; readonly identity: Export }
  | { readonly kind: 'external'; readonly exported: Export; readonly identity: Export };

// A conflict must survive forwarding and caching. Treating it as a missing
// export would let a later star edge incorrectly select one of its bindings.
const ambiguous = Symbol('ambiguous export');
type ExportResult = ValueExport | typeof ambiguous | null;

const imports = new WeakMap<Module, ReadonlyMap<Binding, Import>>();
const exports = new WeakMap<Module, Map<string, ExportResult>>();
const metadata = new WeakMap<Module, {
  readonly direct: ReadonlyMap<string, Export>;
  readonly stars: readonly Export[];
}>();

function exportsOf(module: Module) {
  let indexed = metadata.get(module);
  if (indexed === undefined) {
    const direct = new Map<string, Export>();
    const stars: Export[] = [];

    for (const entry of module.exports) {
      if (entry.typeOnly) {
        continue;
      }
      if (entry.name !== null) {
        direct.set(entry.name, entry);
      } else if (entry.kind === 'star') {
        stars.push(entry);
      }
    }

    indexed = { direct, stars };
    metadata.set(module, indexed);
  }
  return indexed;
}

/** The import declaring `binding`, if it is one. */
export function importOf(binding: Binding): Import | undefined {
  let indexed = imports.get(binding.file);

  if (indexed === undefined) {
    indexed = new Map(binding.file.imports.flatMap((entry) => {
      return entry.local === null ? [] : [[entry.local, entry] as const];
    }));
    imports.set(binding.file, indexed);
  }

  return indexed.get(binding);
}

/** The `@auwla/*` package (or custom runtime specifier) a value import names, when this build does not compile it. */
export function frameworkPackage(binding: Binding, runtimePath = '@auwla/runtime'): string | null {
  const entry = importOf(binding);
  const framework = entry !== undefined && !entry.typeOnly && entry.resolvedFile === null
    && (entry.specifier.startsWith('@auwla/') || entry.specifier === runtimePath);
  return framework ? entry.specifier : null;
}

/** The name a binding has in the module it was imported from. */
export function importedName(binding: Binding): string | null {
  return importOf(binding)?.name ?? null;
}

/**
 * A call to the runtime's `mount`. It looks up the root factory of the component it is
 * given, and neither exposes that function nor passes it anything from the caller.
 */
export function isFrameworkMount(module: Module, call: Node, runtimePath = '@auwla/runtime'): boolean {
  if (!is.CallExpression(call) || !is.Identifier(call.callee)) {
    return false;
  }

  const binding = module.referenceOf(call.callee)?.binding ?? null;
  return binding !== null && frameworkPackage(binding, runtimePath) !== null && importedName(binding) === 'mount';
}

/**
 * The function `serverFormAction(call, …)` returns: `call` itself, which it registers for a form's
 * native submit. A server function that writes and takes a schema is generated as
 * `export const addNote = serverFormAction((input) => $fetch(…), …)` (`server/generate.ts`).
 */
export function registeredFormAction(module: Module, node: Node): Node | null {
  if (!is.CallExpression(node) || !is.Identifier(node.callee)) {
    return null;
  }

  const binding = module.referenceOf(node.callee)?.binding ?? null;
  const imported = binding === null ? undefined : importOf(binding);
  const registers = imported !== undefined && !imported.typeOnly
    && imported.specifier === '@auwla/data/internal' && imported.name === 'serverFormAction';
  return registers ? node.arguments[0] ?? null : null;
}

export function isValueImport(binding: Binding): boolean {
  const entry = importOf(binding);
  return entry !== undefined && !entry.typeOnly;
}

/** A linked live binding; a default expression captures a separate native value. */
export function importedBinding(binding: Binding): Binding | null {
  const entry = importOf(binding);
  if (entry === undefined || entry.typeOnly || entry.resolvedFile === null || entry.name === null) {
    return null;
  }

  const target = valueExport(entry.resolvedFile, entry.name);
  return target?.kind === 'binding' ? target.binding : null;
}

/** A native namespace, including a namespace forwarded by a named export. */
export function namespaceModule(binding: Binding): Module | null {
  const entry = importOf(binding);
  if (entry?.resolvedFile == null || entry.typeOnly) {
    return null;
  }
  if (isNamespaceImport(entry)) {
    return entry.resolvedFile;
  }

  const target = entry.name === null ? null : valueExport(entry.resolvedFile, entry.name);
  return target?.kind === 'namespace' ? target.module : null;
}

/** The binding a namespace's `name` property reads, through re-exports; null for anything else. */
export function namespaceExport(namespace: Module, name: string): Binding | null {
  const target = valueExport(namespace, name);
  return target?.kind === 'binding' ? target.binding : null;
}

/** Runtime names only: erased types and ambiguous star exports are not properties. */
export function valueExportNames(module: Module): readonly string[] {
  return module.exportedNames().filter((name) => valueExport(module, name) !== null);
}

/** Public explicit exports; native star edges must remain native, including unknown packages. */
export function explicitValueExportNames(module: Module): readonly string[] {
  return [...exportsOf(module).direct].flatMap(([name, entry]) => {
    const binding = entry.local ?? module.resolveExport(name)?.binding;
    return binding != null && !valueBinding(binding) ? [] : [name];
  });
}

/** A captured expression used through a linked import. */
export function capturedImport(binding: Binding): Export | null {
  const entry = importOf(binding);
  return entry?.resolvedFile && entry.name !== null && !entry.typeOnly
    ? capturedExport(entry.resolvedFile, entry.name)
    : null;
}

/** The original expression, including through barrels; declarations keep their native hoisting. */
export function capturedExport(module: Module, name: string): Export | null {
  const target = valueExport(module, name);
  if (target?.kind !== 'expression' || !is.ExportDefaultDeclaration(target.exported.node)) {
    return null;
  }

  const value = target.exported.node.declaration;
  return is.FunctionDeclaration(value) || is.ClassDeclaration(value) ? null : target.exported;
}

/**
 * A default with no binding of its own, through barrels: a captured expression
 * (`export default { … }`), or an anonymous class or function declaration (`export default class
 * { … }`). Nothing names it in its module, so only an importer reaches it.
 */
export function anonymousDefault(module: Module, name: string): Export | null {
  const target = valueExport(module, name);
  return target?.kind === 'expression' && is.ExportDefaultDeclaration(target.exported.node) ? target.exported : null;
}

/** The anonymous default an import names (`anonymousDefault`). */
export function importedAnonymousDefault(binding: Binding): Export | null {
  const entry = importOf(binding);
  return entry?.resolvedFile && entry.name !== null && !entry.typeOnly
    ? anonymousDefault(entry.resolvedFile, entry.name)
    : null;
}

/**
 * The uncompiled modules an export may come from, through barrels: `export { sdk } from 'lib'`,
 * `export * as sdk from 'lib'`, an import passed on (`import { sdk } from 'lib'; export { sdk }`),
 * or `export * from 'lib'` for a name no compiled module defines. Empty when the program defines it.
 */
export function outsideSpecifiers(module: Module, name: string, visited = new Map<Module, Set<string>>()): readonly string[] {
  const names = visited.get(module) ?? new Set<string>();
  if (names.has(name)) return [];
  visited.set(module, names.add(name));
  const { direct, stars } = exportsOf(module);
  const entry = direct.get(name);

  if (entry !== undefined) {
    if (entry.kind === 'reExport' || entry.kind === 'namespace') {
      if (entry.resolvedFile === null) return entry.specifier === null ? [] : [entry.specifier];
      return entry.fromName === null ? [] : outsideSpecifiers(entry.resolvedFile, entry.fromName, visited);
    }
    const imported = entry.local === null ? undefined : importOf(entry.local);
    if (imported === undefined || imported.typeOnly) return [];
    if (imported.resolvedFile === null) return [imported.specifier];
    return imported.name === null ? [] : outsideSpecifiers(imported.resolvedFile, imported.name, visited);
  }

  // `export *` never forwards a default.
  if (name === 'default') return [];
  const known = valueExport(module, name);
  // A module of the program defines it, or forwards one of its own modules under that name.
  const defined = known !== null && known.kind !== 'external'
    && (known.kind !== 'binding' || importOf(known.binding) === undefined);
  if (defined) return [];
  return stars.flatMap((star) => star.resolvedFile === null
    ? star.specifier === null ? [] : [star.specifier]
    : outsideSpecifiers(star.resolvedFile, name, visited));
}

/**
 * A JSON file, also with what a bundler reads behind it (`./film.json?raw` is its text). It holds plain data and no code:
 * no getter, no closure, no timer. So it is no foreign code (`features/handlers/foreign-values.ts`), and what it gives is
 * data of the program's own.
 */
export function isDataFile(specifier: string): boolean {
  return /\.json(?:\?|$)/.test(specifier);
}

/**
 * Whether the name is an import of what a JSON file holds, straight or through the program's own modules. No compiled
 * module defines that data, so the module that reads it follows it, as it does a constant of its own.
 */
export function importsData(binding: Binding): boolean {
  const imported = importOf(binding);
  if (imported === undefined || imported.typeOnly) return false;
  if (imported.resolvedFile === null) return isDataFile(imported.specifier);
  const outside = imported.name === null ? [] : outsideSpecifiers(imported.resolvedFile, imported.name);
  return outside.some(isDataFile);
}

/** The uncompiled modules `module` forwards from, whatever the name: `export … from 'lib'`. */
export function forwardedSpecifiers(module: Module): readonly string[] {
  return module.exports.flatMap((entry) => {
    return entry.typeOnly || entry.resolvedFile !== null || entry.specifier === null ? [] : [entry.specifier];
  });
}

/** What an importer of `name` gets, through barrels; null for a type, or a name two stars dispute. */
export function valueExport(module: Module, name: string): ValueExport | null {
  const result = resolveValueExport(module, name);
  return result === ambiguous ? null : result;
}

function resolveValueExport(module: Module, name: string, visited = new Map<Module, Set<string>>()): ExportResult {
  const root = visited.size === 0;
  const cached = exports.get(module)?.get(name);
  if (cached !== undefined) {
    return cached;
  }

  const names = visited.get(module) ?? new Set<string>();
  if (names.has(name)) {
    return null;
  }
  names.add(name);
  visited.set(module, names);

  const indexed = exportsOf(module);
  const direct = indexed.direct.get(name);
  let target: ExportResult = null;

  if (direct !== undefined) {
    target = directExport(direct, visited);
  } else if (name !== 'default') {
    for (const entry of indexed.stars) {
      if (entry.resolvedFile === null) {
        continue;
      }
      const candidate = resolveValueExport(entry.resolvedFile, name, visited);
      if (candidate === null) {
        continue;
      }
      if (candidate === ambiguous || (target !== null && target.identity !== candidate.identity)) {
        target = ambiguous;
        break;
      }
      target = candidate;
    }
  }

  // A partial traversal through a cycle cannot establish an absent export.
  // Keep one visited set for the whole query, as native star resolution does:
  // repeated diamonds must not expand the same dependency exponentially.
  // Cache completed root queries only; the analyzer models are immutable.
  if (root) {
    const indexed = exports.get(module) ?? new Map<string, ExportResult>();
    indexed.set(name, target);
    exports.set(module, indexed);
  }
  return target;
}

function directExport(entry: Export, visited: Map<Module, Set<string>>): ExportResult {
  if (entry.local !== null && !valueBinding(entry.local)) {
    return null;
  }
  if (entry.kind === 'namespace' && entry.resolvedFile !== null) {
    return { kind: 'namespace', module: entry.resolvedFile, identity: entry.resolvedFile };
  }
  if (entry.kind === 'reExport') {
    return entry.resolvedFile !== null && entry.fromName !== null
      ? resolveValueExport(entry.resolvedFile, entry.fromName, visited)
      : { kind: 'external', exported: entry, identity: entry };
  }

  if (is.ExportDefaultDeclaration(entry.node)) {
    const value = entry.node.declaration;
    if (!is.FunctionDeclaration(value) && !is.ClassDeclaration(value)) {
      return { kind: 'expression', exported: entry, identity: entry };
    }
    if (entry.local === null) {
      return { kind: 'expression', exported: entry, identity: entry };
    }
  }

  const binding = entry.local;
  if (binding === null || !valueBinding(binding)) {
    return null;
  }
  const imported = importOf(binding);
  if (imported?.resolvedFile) {
    if (isNamespaceImport(imported)) {
      return { kind: 'namespace', module: imported.resolvedFile, identity: imported.resolvedFile };
    }
    return imported.name === null ? null : resolveValueExport(imported.resolvedFile, imported.name, visited);
  }
  return { kind: 'binding', binding, identity: binding };
}

function valueBinding(binding: Binding): boolean {
  return binding.visibleIn('value') && !binding.has(BindingFlags.TypeImport);
}

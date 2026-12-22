/** Value exports on the analyzer's linked graph, preserving native binding identity. */
import { BindingFlags, type Binding, type Export, type Import, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { isNamespaceImport, type Module } from '../syntax';

type ValueExport =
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

function valueExport(module: Module, name: string): ValueExport | null {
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

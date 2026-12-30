/**
 * resolve: parsed modules → `Resolved` (`wiki/compiler/core.md`).
 *
 * One `yuku` project holds every module, so imports resolve across
 * files. yuku gives bindings, references, imports and exports; this stage adds
 * the write sites yuku does not track (`writes.ts`) and the host globals the
 * program writes (`globals.ts`). Later stages ask `Resolved`
 * about bindings and never look names up themselves.
 */
import { BindingFlags, Project, type Binding, type Export, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, type Module } from '../syntax';
import type { CompileModulesOptions } from '../../options';
import { CompileError, compilerBug, type CompileWarning } from '../diagnostics';
import type { ParsedModule } from '../parse';
import type { SourceStylesheet } from '../parse/languages';
import { composeOrigins, type TextOrigin } from '../parse/text-edits';
import { withAmbientImports } from './ambient';
import { findGlobalWrites, type GlobalWrites } from './globals';
import { importResolver, withRequireImports } from './imports';
import { capturedExport, importedBinding, namespaceModule } from './exports';
import { neverChanges } from './members';
import { isRouteModuleLoad } from './route-loads';
import { findWrites, type WriteSite } from './writes';

export type { GlobalWrites } from './globals';
export { isWrittenGlobal } from './globals';
export type { PathKey, WriteKind, WriteSite } from './writes';
export type { Binding, Reference } from 'yuku';
export type { Module } from '../syntax';
export { declaringRunner, runnerOf } from './writes';
export { namespaceExport, namespaceModule } from './exports';

export interface ResolvedModule {
  readonly stylesheet?: SourceStylesheet;
  readonly warnings?: readonly CompileWarning[];
  readonly path: string;
  /** yuku's model: bindings, references, imports, exports, scopes, the AST. */
  readonly module: Module;
  readonly hasJsx: boolean;
  /** Every place each binding may change: reassignment and mutation. */
  readonly writes: ReadonlyMap<Binding, readonly WriteSite[]>;
  /** The text as the caller gave it, which source maps point into. */
  readonly authored: string;
  /** Where each offset of the analyzed text (`module.source`) was in `authored`. */
  readonly origin: TextOrigin;
}

export interface Resolved {
  /** In the order the caller gave them. */
  readonly modules: readonly ResolvedModule[];
  /** Host globals the program writes; every other global is not an input. */
  readonly globals: GlobalWrites;
  /** The write sites of a binding in any module. */
  writesOf(binding: Binding): readonly WriteSite[];
  /** Whether code outside this graph can reach this binding through an entry's exports. */
  usedOutside(module: Module, binding: Binding | null): boolean;
  /**
   * The same, for code that can give it something. A page that loads with its route (`route-loads.ts`) is reached from
   * outside, by the router, which gives it only what the elements that show it in this graph say.
   */
  givenOutside(module: Module, binding: Binding | null): boolean;
  /** Whether the module is declared server-only code (the `serverOnly` option): backend code. */
  serverOnly(module: Module): boolean;
  /** The runtime import specifier for this compilation (`@auwla/runtime`, or custom e.g. `auwla-native-runtime`). */
  readonly runtimePath: string;
  /** Whether an import from outside the graph brings in no requests of its own (`makesNoSources`). */
  makesNoSources(module: Module, specifier: string): boolean;
}

/**
 * Type-only imports are visible to value-space lookup in yuku, but are erased.
 * So are the parameters of a type: `id` in `select: (id: number) => void`
 * is a parameter binding to yuku, and does not exist at runtime.
 */
export function isRuntimeBinding(binding: Binding): boolean {
  return binding.visibleIn('value') && !binding.has(BindingFlags.TypeImport) && !declaredInType(binding);
}

/** Nodes whose whole subtree is a type, erased from the emitted program. */
const TYPE_ONLY = new Set([
  'TSTypeAnnotation', 'TSFunctionType', 'TSConstructorType', 'TSMethodSignature',
  'TSCallSignatureDeclaration', 'TSConstructSignatureDeclaration', 'TSDeclareFunction',
  'TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSTypeLiteral',
]);

function declaredInType(binding: Binding): boolean {
  const name = binding.declarations[0];
  if (name === undefined) return false;
  for (const ancestor of binding.file.ancestors(name)) {
    if (TYPE_ONLY.has(ancestor.type)) return true;
  }
  return false;
}

export function isParameter(binding: Binding): boolean {
  return binding.has(BindingFlags.Parameter);
}

/** For an import, the binding it names in a compiled module (through re-exports); otherwise null. */
export function importedDefinition(binding: Binding): Binding | null {
  return importedBinding(binding);
}

export function resolve(parsed: readonly ParsedModule[], options: CompileModulesOptions): Resolved {
  const paths = parsed.map((module) => module.path);
  const resolveImport = importResolver(paths, options);
  const project = new Project({ resolve: resolveImport });

  const modules = parsed.map((input): ResolvedModule => {
    const settings = { lang: input.lang, sourceType: 'module' } as const;
    const required = withRequireImports(input, parsed, resolveImport);
    const source = required.text;
    let module = project.set(input.path, source, settings);
    const ambient = withAmbientImports(module, source);

    if (ambient !== null) {
      module = project.set(input.path, ambient, settings);
    }

    const error = module.diagnostics.find((diagnostic) => diagnostic.severity === 'error');
    if (error !== undefined) {
      // Parse already checked the authored text, so this is lowered code.
      throw CompileError.at(compilerBug(`lowering TypeScript wrote code that doesn't parse (${error.message})`), input.path, source, error.start);
    }
    // Ambient imports are appended, so they move no offset (`ambient.ts`).
    const origin = composeOrigins(required.origin, input.origin);
    return {
      path: input.path, module, hasJsx: input.hasJsx, writes: findWrites(module), authored: input.authored, origin,
      ...(input.stylesheet === undefined ? {} : { stylesheet: input.stylesheet }),
      ...(input.warnings === undefined ? {} : { warnings: input.warnings }),
    };
  });

  // The project links its files when a query first crosses one.
  const byModule = new Map(modules.map((entry) => [entry.module, entry]));
  const globals = findGlobalWrites(modules.map((entry) => entry.module));
  const writesOf = (binding: Binding) => byModule.get(binding.file)?.writes.get(binding) ?? [];
  return {
    modules, globals, writesOf,
    usedOutside: outsideUses(modules, options.entries, dynamicallyImported(modules)),
    givenOutside: outsideUses(modules, options.entries, dynamicallyImported(modules, (module, load) => !isRouteModuleLoad(module, load))),
    serverOnly: declaredServerOnly(modules, options.serverOnly ?? []),
    runtimePath: options.runtimePath ?? '@auwla/runtime',
    makesNoSources: (module, specifier) => {
      return options.makesNoSources?.(specifier, byModule.get(module)?.path ?? '') === true;
    },
  };
}

/**
 * The modules `paths` name: each is a module (`./server.ts`) or a folder holding modules
 * (`./server`, the same as `server/`).
 */
function declaredServerOnly(modules: readonly ResolvedModule[], paths: readonly string[]): Resolved['serverOnly'] {
  if (paths.length === 0) return () => false;
  const bare = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const named = paths.map(bare);
  const inside = new Set(modules.filter((entry) => {
    const path = bare(entry.path);
    return named.some((name) => path === name || path.startsWith(`${name}/`));
  }).map((entry) => entry.module));
  return (module) => inside.has(module);
}

/** `import(name)` with a specifier only known at run time, which the analyzer does not record. */
export function hasComputedImport(module: Module): boolean {
  return findAll(module.program, 'ImportExpression').some((node) => !is.Literal(node.source));
}

/** Every module an `import()` can reach, or one that `counts`. A specifier worked out at run time could name any of them. */
export function dynamicallyImported(
  modules: readonly ResolvedModule[],
  counts: (module: Module, load: Node) => boolean = () => true,
): ReadonlySet<Module> {
  if (modules.some(({ module }) => hasComputedImport(module))) {
    return new Set(modules.map(({ module }) => module));
  }

  const compiled = new Set(modules.map((entry) => entry.module));
  const reached = new Set<Module>();

  for (const { module } of modules) {
    for (const imported of module.imports) {
      const target = imported.resolvedFile;
      if (imported.kind === 'dynamic' && !imported.typeOnly && target !== null && compiled.has(target) && counts(module, imported.node)) {
        reached.add(target);
      }
    }
  }

  return reached;
}

/**
 * The modules reached by `import()` that export something that can change. Their namespace
 * can sit in any variable, so reading state through it is a read the compiler cannot name
 * (`wiki/compiler/linking.md`, "A namespace from import()"). A lazy page exporting only its
 * components and constants is not one, and costs nothing.
 */
export function openNamespaces(resolved: Resolved): ReadonlySet<Module> {
  const open = new Set<Module>();

  for (const module of dynamicallyImported(resolved.modules)) {
    const canChange = module.exportedNames().some((name) => {
      const captured = capturedExport(module, name);
      if (captured !== null) return !isConstantDefault(captured);
      const definition = module.resolveExport(name)?.binding;
      return definition != null && !neverChanges(resolved, definition);
    });
    if (canChange) open.add(module);
  }

  return open;
}

/** `export default 42` or `export default () => …`: its value is fixed when the file runs. */
function isConstantDefault(exported: Export): boolean {
  const value = is.ExportDefaultDeclaration(exported.node) ? exported.node.declaration : null;
  return is.Literal(value) || is.Function(value);
}

/**
 * An entry's own exports, and what it forwards from other modules. A module that is
 * not an entry is reached only through imports, which the graph can see by name. A
 * namespace or a dynamic import (`loaded`) is not followed by name, so its module counts as an entry.
 */
function outsideUses(
  modules: readonly ResolvedModule[],
  entries: readonly string[] | undefined,
  loaded: ReadonlySet<Module>,
): Resolved['usedOutside'] {
  if (entries === undefined) return () => true;

  const named = new Set(entries);
  const open = new Set(modules.filter((entry) => named.has(entry.path)).map((entry) => entry.module));

  for (const { module } of modules) {
    for (const binding of module.bindings) {
      const namespace = namespaceModule(binding);
      if (namespace !== null) open.add(namespace);
    }
  }
  for (const module of loaded) open.add(module);

  const forwarded = new Set<Binding>();
  for (const module of open) {
    for (const name of module.exportedNames()) {
      const binding = module.resolveExport(name)?.binding;
      if (binding !== null && binding !== undefined) forwarded.add(binding);
    }
  }
  return (module, binding) => open.has(module) || (binding !== null && forwarded.has(binding));
}

/**
 * Incremental compilation cache owned by `createProject()` (`project.ts`).
 *
 * Keeps two independent, conservative layers so editing one file in a large app only re-parses,
 * re-plans, re-emits, and re-prints the affected modules while preserving byte-for-byte identical
 * output to a cold build:
 *
 * 1. `parsed`: caches `ParsedModule` by `(path, source)` so unchanged `.auwla`/`.tsx` files skip
 *    JSX+ normalization, CSS scoping, and AST parsing.
 * 2. `emitted`: caches printed `{ code, map }` per module keyed on all global program invariants
 *    (`inForeignProgram`, `resolved.globals`, `requestOwned`, compiler options) plus the module's
 *    own source, resolved import targets, and route splits. Any module that changed, transitively
 *    imports a changed file, or is imported by a file whose source changed is re-compiled fresh.
 */
import type { ParsedModule } from '../core/parse';
import type { SourceMap } from '../core/emit/source-map';
import type { Resolved } from '../core/resolve';
import { dynamicallyImported, namespaceModule } from '../core/resolve';
import { anonymousDefault, capturedExport } from '../core/resolve/exports';
import type { LoadTwin, PrintedRouteSplit, RouteModule } from '../features/routes';
import type { CompileModulesOptions } from '../options';

export interface CachedEmittedModule {
  readonly signature: string;
  readonly code: string;
  readonly map?: SourceMap;
}

export interface IncrementalCache {
  /** Parsed modules keyed by project path; valid while `source` matches. */
  readonly parsed: Map<string, { readonly source: string; readonly module: ParsedModule }>;
  /** Previous build's raw sources by path, to identify which files actually changed. */
  previousSources: Map<string, string>;
  /** Previous build's global program invariant signature. */
  globalSignature: string;
  /** Emitted JS + optional source map keyed by project path. */
  readonly emitted: Map<string, CachedEmittedModule>;
}

export function createIncrementalCache(): IncrementalCache {
  return {
    parsed: new Map(),
    previousSources: new Map(),
    globalSignature: '',
    emitted: new Map(),
  };
}

/** Global program invariants that can affect how any module in the program emits. */
export function programInvariantSignature(
  resolved: Resolved,
  options: CompileModulesOptions,
  foreignProgram: boolean,
  requestOwnedCount: number,
): string {
  const g = resolved.globals;
  const globalsSig = `${g.any ? 1 : 0}:${g.fromText ? 1 : 0}:${[...g.names].sort().join(',')}`;
  const opt = options.optimize === false
    ? '0'
    : options.optimize === true || options.optimize === undefined
      ? '1'
      : `skip:${[...options.optimize.skip].sort().join(',')}`;
  return [
    options.routedEnvironment ?? '',
    options.dataDelivery ?? '',
    options.base ?? '',
    options.hot === true ? '1' : '0',
    options.sourceMaps === true ? '1' : '0',
    opt,
    options.runtimePath ?? '',
    options.hotRuntimePath ?? '',
    (options.serverOnly ?? []).join(','),
    (options.entries ?? []).join(','),
    foreignProgram ? '1' : '0',
    String(requestOwnedCount),
    globalsSig,
  ].join('|');
}

/** All resolved module targets that a module imports or re-exports from. */
function resolvedDependencies(entry: Resolved['modules'][number]): readonly string[] {
  const targets = new Set<string>();
  for (const imp of entry.module.imports) {
    if (typeof imp.resolvedFile?.path === 'string') targets.add(imp.resolvedFile.path);
  }
  for (const exp of entry.module.exports) {
    if (typeof exp.resolvedFile?.path === 'string') targets.add(exp.resolvedFile.path);
  }
  return [...targets].sort();
}

/** Per-module structural signature covering source, resolved import targets, and route splits. */
export function moduleSignature(
  entry: Resolved['modules'][number],
  source: string,
  routeSplits: ReadonlyMap<string, readonly PrintedRouteSplit[]>,
): string {
  const deps = resolvedDependencies(entry);
  const splits = routeSplits.get(entry.path);
  const splitSig = splits === undefined
    ? ''
    : splits.map((s) => `${s.local}:${s.key}`).sort().join(',');
  return `${source.length}:${source}\0${deps.join(';')}\0${splitSig}`;
}

/**
 * Computes the set of module paths that are provably unchanged and safe to reuse verbatim from
 * `cache.emitted` (skipping `planModule`, `optimize`, `emitDom`, `verify`, and `print`).
 */
export function reusableModules(
  cache: IncrementalCache,
  modules: Readonly<Record<string, string>>,
  resolved: Resolved,
  routeSplits: ReadonlyMap<string, readonly PrintedRouteSplit[]>,
  routeModules: ReadonlyMap<string, RouteModule>,
  loadTwins: ReadonlyMap<string, LoadTwin>,
  options: CompileModulesOptions,
  globalSignature: string,
): { readonly skip: ReadonlySet<string>; readonly signatures: ReadonlyMap<string, string> } {
  const signatures = new Map<string, string>();
  for (const entry of resolved.modules) {
    signatures.set(
      entry.path,
      moduleSignature(entry, modules[entry.path] ?? entry.module.source, routeSplits),
    );
  }

  // First build, or global invariants changed, or whole-program linking/barrels are active:
  // conservatively recompile every module (still benefits from `cache.parsed`).
  const hasNamespaceOrDynamic = dynamicallyImported(resolved.modules).size > 0
    || resolved.modules.some(({ module }) => module.bindings.some((binding) => namespaceModule(binding) !== null));
  if (
    cache.emitted.size === 0
    || cache.globalSignature !== globalSignature
    || hasNamespaceOrDynamic
    || (options.pureBarrels?.length ?? 0) > 0
  ) {
    return { skip: new Set(), signatures };
  }

  // Find modules whose raw source changed or that are new/removed since the last build.
  const sourceChanged = new Set<string>();
  for (const [path, source] of Object.entries(modules)) {
    if (cache.previousSources.get(path) !== source) sourceChanged.add(path);
  }
  for (const oldPath of cache.previousSources.keys()) {
    if (!(oldPath in modules)) sourceChanged.add(oldPath);
  }

  // Build adjacency maps over resolved module imports and re-exports.
  const forward = new Map<string, Set<string>>(); // importer -> imports
  const reverse = new Map<string, Set<string>>(); // target -> importers
  for (const entry of resolved.modules) {
    let deps = forward.get(entry.path);
    if (deps === undefined) forward.set(entry.path, deps = new Set());
    for (const target of resolvedDependencies(entry)) {
      deps.add(target);
      let rev = reverse.get(target);
      if (rev === undefined) reverse.set(target, rev = new Set());
      rev.add(entry.path);
    }
  }

  const dirty = new Set<string>(sourceChanged);

  // 1. Any module that transitively imports a source-changed module is dirty.
  const revStack = [...sourceChanged];
  while (revStack.length > 0) {
    const current = revStack.pop()!;
    for (const importer of reverse.get(current) ?? []) {
      if (!dirty.has(importer)) {
        dirty.add(importer);
        revStack.push(importer);
      }
    }
  }

  // 2. Any module transitively imported by a source-changed module is dirty (a new import in a
  //    changed file can turn a target's export into shared state or a captured export).
  const fwdStack = [...sourceChanged];
  while (fwdStack.length > 0) {
    const current = fwdStack.pop()!;
    for (const dep of forward.get(current) ?? []) {
      if (!dirty.has(dep)) {
        dirty.add(dep);
        fwdStack.push(dep);
      }
    }
  }

  // 3. Any module involved in multi-page route splitting or load twins is kept dirty.
  for (const rm of routeModules.values()) dirty.add(rm.source);
  for (const twin of loadTwins.values()) dirty.add(twin.source);

  // 4. Any module whose signature changed (e.g. routeSplits or resolved import path changed).
  for (const [path, sig] of signatures) {
    const cached = cache.emitted.get(path);
    if (cached === undefined || cached.signature !== sig) dirty.add(path);
  }

  // 5. Ensure `planCapturedValues` always has the owner plan for any captured default imported by a dirty module.
  const byPath = new Map(resolved.modules.map((m) => [m.path, m]));
  const captureStack = [...dirty];
  while (captureStack.length > 0) {
    const current = captureStack.pop()!;
    for (const dep of forward.get(current) ?? []) {
      if (dirty.has(dep)) continue;
      const target = byPath.get(dep);
      if (
        target !== undefined
        && (capturedExport(target.module, 'default') !== null || anonymousDefault(target.module, 'default') !== null)
      ) {
        dirty.add(dep);
        captureStack.push(dep);
      }
    }
  }

  const skip = new Set<string>();
  for (const entry of resolved.modules) {
    if (!dirty.has(entry.path) && cache.emitted.has(entry.path)) {
      skip.add(entry.path);
    }
  }
  return { skip, signatures };
}

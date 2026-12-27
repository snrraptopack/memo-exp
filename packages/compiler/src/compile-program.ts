/**
 * Production stage order (`wiki/compiler/README.md`, rule 3). The frontend
 * sequence is shared with read-only inspection in analysis/frontend.ts:
 *
 *   parse → resolve → graph → plan → optimize → emit
 *
 * Phase 3 adds template planning and DOM emission. Modules without JSX retain
 * their authored behavior; the plan replaces only component functions.
 */
import type { Node } from 'yuku';
import { findAll } from './core/syntax';
import { CompileError, compilerBug, type CompileWarning } from './core/diagnostics';
import { sendsWholePages } from './server/whole-pages';
import { browserGlobalWarnings } from './features/browser-globals';
import { authoredError, languageOf } from './core/parse/languages';
import { emitDom } from './core/emit/dom';
import { printJavaScript, printWithSourceMap } from './core/emit/print';
import { verifyEmittedBindings } from './core/emit/verify';
import type { SourceMap } from './core/emit/source-map';
import type { Resolved } from './core/resolve';
import { analyzeFrontend } from './analysis/frontend';
import { planModules, preparePlanFacts } from './core/plan';
import type { CompileModulesOptions, CompileOptions } from './options';
import { optimizeModules } from './optimize';
import { linkModuleNamespaces, type EmittedModule } from './link/modules';
import { planCapturedValues } from './link/captured-plan';
import { emitNamespaceReads, markNamespaceReads } from './link/open-namespaces';
import { emitCapturedValues } from './link/captured-dom';
import { withRequestOwnedState } from './features/state/request-dom';
import { lowerFetchImport, markExplicitFetches } from './features/sources/delivery';
import { barrelExports, resolveSpecifiers, type BarrelExport, type Barrels } from './link/specifiers';
import { addHotRuntime, hotModule, type HotModule } from './features/hot';
import { loadTwinTrees, reexportTree, routeModuleTrees, splitRouteImports, wholeTwin, type LoadTwin, type RouteModule } from './features/routes';
import { copy } from './core/emit/copy';
import { relativeModule } from './core/resolve/imports';
import { stylesheetResolver } from './core/assets/stylesheets';
import {
  computeExportFacts,
  programInvariantSignature,
  reusableModules,
  type IncrementalCache,
} from './project/incremental';

const NO_COMPONENTS: HotModule = { definesComponents: false, accepts: false };

export interface ModuleArtifacts {
  readonly output: Record<string, string>;
  /** Generated native CSS companions, separate from JavaScript output. */
  readonly css?: Readonly<Record<string, string>>;
  /** Each module's source map, when `sourceMaps` is set. */
  readonly maps?: Record<string, SourceMap>;
  /**
   * Route components that load with their route (`features/routes/split.ts`), by key, with the
   * module that holds each. A tool maps the module to its chunk's styles, which the server links
   * on a page it renders (`wiki/compiler/routes.md`, "A lazy route's styles").
   */
  readonly routeComponents?: Readonly<Record<string, string>>;
  /**
   * Every full route pattern the program renders, sorted (`features/routes/index.ts`). A tool
   * writes them as `.auwla/routes.d.ts` (`wiki/compiler/routes.md`, "Route types").
   */
  readonly routes?: readonly string[];
  /**
   * The `routeComponents` keys each pattern of `routes` loads before it shows, with the routes
   * around it (`features/routes/index.ts`). The build report sums a route's chunks from it
   * (`project/report.ts`). Present with `routes`.
   */
  readonly routeLoads?: Readonly<Record<string, readonly string[]>>;
  /**
   * What compiles but will likely fail at run time, for a tool to print. Present when there is any.
   * Today: browser globals a component reads while it renders, in a server's build
   * (`features/browser-globals`).
   */
  readonly warnings?: readonly CompileWarning[];
}

/** Compiles one module on its own. Returns its JavaScript. */
export function compile(source: string, options: CompileOptions = {}): string {
  const id = options.moduleId ?? './App.tsx';
  // The extension chooses the language, and a bare id has none.
  const path = /\.[cm]?[jt]sx?$/.test(id) || languageOf(id, options.languages) !== undefined ? id : `${id}.tsx`;
  return compileModules({ [path]: source }, options)[path]!;
}

/** Compiles a set of modules that may import each other. Returns JavaScript by path. */
export function compileModules(
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions = {},
): Record<string, string> {
  return compileProgram(modules, options).output;
}

/** Finish the artifacts shared by the browser and the build-tool entry points. */
export function moduleArtifacts(
  { output, maps, resolved, routeComponents, routePatterns, routeLoads, warnings }: ReturnType<typeof compileProgram>,
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions,
): ModuleArtifacts {
  const css: Record<string, string> = {};
  const resolveStyleSource = stylesheetResolver(modules, options);
  for (const module of resolved.modules) {
    if (module.stylesheet !== undefined) {
      const stylesheet = module.stylesheet.code;
      css[module.stylesheet.path] = typeof stylesheet === 'string' ? stylesheet : stylesheet.render(resolveStyleSource);
    }
  }
  return {
    output,
    ...(Object.keys(css).length === 0 ? {} : { css }),
    ...(maps === undefined ? {} : { maps }),
    ...(routeComponents.size === 0 ? {} : { routeComponents: Object.fromEntries(routeComponents) }),
    ...(routePatterns.length === 0 ? {} : { routes: routePatterns, routeLoads: Object.fromEntries(routeLoads) }),
    ...(warnings.length === 0 ? {} : { warnings }),
  };
}

export function compileProgram(
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions,
  cache?: IncrementalCache,
): {
  output: Record<string, string>; maps?: Record<string, SourceMap>; resolved: Resolved;
  routeComponents: ReadonlyMap<string, string>; routePatterns: readonly string[];
  routeLoads: ReadonlyMap<string, readonly string[]>; warnings: readonly CompileWarning[];
} {
  const frontend = analyzeFrontend(modules, options, cache?.parsed);
  if (options.wholePages === 'detect') options = { ...options, wholePages: sendsWholePages(frontend.resolved) };
  try {
    const { routeComponents, routePatterns, routeLoads } = frontend;
    const languageWarnings = frontend.resolved.modules.flatMap((entry) => entry.warnings ?? []);
    // The server's build renders the components, so only it warns about what a server lacks.
    const warnings = [
      ...languageWarnings,
      ...(options.routedEnvironment === 'server' ? browserGlobalWarnings(frontend.resolved, frontend.graph.components) : []),
    ];
    return { ...compileAnalyzed(frontend, modules, options, cache), routeComponents, routePatterns, routeLoads, warnings };
  } catch (error) {
    // Planning and emission locate errors in the analyzed text; a language module's author wrote other text.
    const texts = frontend.resolved.modules.map((module) => ({
      path: module.path, analyzed: module.module.source, authored: module.authored, origin: module.origin,
    }));
    throw authoredError(error, texts, options.languages);
  }
}

function compileAnalyzed(
  { resolved, graph, routeSplits, routeModules, loadTwins }: ReturnType<typeof analyzeFrontend>,
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions,
  cache?: IncrementalCache,
): { output: Record<string, string>; maps?: Record<string, SourceMap>; resolved: Resolved } {
  const server = options.routedEnvironment === 'server';
  const planFacts = preparePlanFacts(graph, graph.queries, graph.components, server);
  let skip: ReadonlySet<string> | undefined;
  let globalSignature = '';
  let signatures: ReadonlyMap<string, string> | undefined;
  let exportFacts: Map<string, string> | undefined;
  if (cache !== undefined) {
    exportFacts = computeExportFacts(resolved, graph, graph.components, planFacts);
    globalSignature = programInvariantSignature(resolved, options, planFacts.foreignProgram);
    const decision = reusableModules(
      cache,
      modules,
      resolved,
      routeSplits,
      routeModules,
      loadTwins,
      options,
      globalSignature,
      exportFacts,
    );
    skip = decision.skip.size > 0 ? decision.skip : undefined;
    signatures = decision.signatures;
  }

  const general = planCapturedValues(planModules(graph, graph.queries, graph.components, server, skip, planFacts), resolved, server);
  const plans = optimizeModules(general, graph, options.optimize ?? true);
  const opensNamespaces = markNamespaceReads(plans, resolved);

  const emitted = new Map<string, EmittedModule>();
  for (const plan of plans) {
    // A lazy route's component is read from the router once printed (`splitRouteImports`); the
    // emitter knows so, to show a run of such routes with one call (`core/emit/route-runs.ts`).
    const tree = emitDom(plan, options, routeSplits.get(plan.module.path));
    const module = plan.module;
    // Every JSX node is compiled. One left over would run through whatever
    // JSX runtime happens to resolve, or fail to load.
    const leftover = findAll(tree, ['JSXElement', 'JSXFragment'])[0];
    if (leftover !== undefined) {
      throw CompileError.at(compilerBug('this JSX was left uncompiled'), module.path, module.module.source, leftover.start);
    }
    const output = { module, tree: tree as Extract<Node, { type: 'Program' }> };
    // Last of the module's own code: a server render's state includes a captured default's.
    emitted.set(module.path, withRequestOwnedState(plan, emitCapturedValues(plan, output, options), options));
  }

  if (opensNamespaces) {
    emitNamespaceReads(plans, emitted, resolved, options);
  }

  const linked = new Map(linkModuleNamespaces(plans, emitted, options));
  // A module printed once per route page has its own lazy routes split first, so each copy keeps
  // what its page reads after the split: the router's reader where a page shows a nested lazy
  // route, and no import of that route's module where a page doesn't (`route-modules.ts`).
  const splitFirst = new Set<string>();
  for (const { source } of routeModules.values()) {
    const splits = routeSplits.get(source);
    const printed = linked.get(source);
    if (splits === undefined || printed === undefined || splitFirst.has(source)) continue;
    splitRouteImports(printed.tree, splits);
    splitFirst.add(source);
  }
  const routeModuleSources = printRouteModules(linked, routeModules);
  printLoadTwins(linked, loadTwins);
  const output: Record<string, string> = {};
  const maps: Record<string, SourceMap> | undefined = options.sourceMaps === true ? {} : undefined;
  const known = new Set(resolved.modules.map((entry) => entry.path));
  const barrels = pureBarrels(linked, known, options);
  const hot = options.hot === true ? new Map(plans.map((plan) => [plan.module.path, hotModule(plan)])) : null;

  if (skip !== undefined && cache !== undefined) {
    for (const path of skip) {
      const entry = cache.emitted.get(path)!;
      output[path] = entry.code;
      if (maps !== undefined && entry.map !== undefined) maps[path] = entry.map;
    }
  }

  for (const [path, emitted] of linked) {
    lowerFetchImport(emitted.tree, emitted.module.module, options);
    markExplicitFetches(emitted.tree);
    const module = emitted.module;
    resolveSpecifiers(emitted.tree, module.path, known, options, barrels);
    // A route module's copy drops the imports its source drops, unless they went before copying.
    const source = routeModuleSources.get(path) ?? path;
    const splits = splitFirst.has(source) ? undefined : routeSplits.get(source);
    if (splits !== undefined) {
      splitRouteImports(emitted.tree, splits);
    }
    if (hot !== null) {
      // A companion output (`./App.aw.tsx`) has no plan: it defines no components.
      addHotRuntime(emitted.tree, hot.get(path) ?? NO_COMPONENTS, options.hotRuntimePath);
    }
    // Catch any unbound compiler-generated identifier (`_MD`, `_data`, `_read_*`, …) at build
    // time rather than letting a miscompile fail at run time far from its source module.
    verifyEmittedBindings(emitted.tree, module.module, path);
    if (maps === undefined) {
      output[path] = printJavaScript(emitted.tree, module.path, module.module.source);
      continue;
    }
    const printed = printWithSourceMap(emitted.tree, module.module, {
      path: module.path, analyzed: module.module.source, authored: module.authored, origin: module.origin,
    });
    output[path] = printed.code;
    maps[path] = printed.map;
  }

  if (cache !== undefined && signatures !== undefined && exportFacts !== undefined) {
    cache.globalSignature = globalSignature;
    cache.previousSources = new Map(Object.entries(modules));
    cache.previousExportFacts = exportFacts;
    // Evict removed modules and store freshly compiled primary outputs.
    for (const oldPath of [...cache.emitted.keys()]) {
      if (!known.has(oldPath)) cache.emitted.delete(oldPath);
    }
    for (const oldPath of [...cache.parsed.keys()]) {
      if (!(oldPath in modules)) cache.parsed.delete(oldPath);
    }
    for (const path of linked.keys()) {
      const sig = signatures.get(path);
      if (sig === undefined) continue;
      cache.emitted.set(path, {
        signature: sig,
        code: output[path]!,
        ...(maps?.[path] === undefined ? {} : { map: maps[path] }),
      });
    }
  }

  return { output, ...(maps === undefined ? {} : { maps }), resolved };
}

/**
 * A module of several route pages is printed once more per page, each copy with its page and what
 * it uses, and once more for what several pages share (`features/routes/route-modules.ts`).
 * Copied before printing changes the tree. When it can't be split, each page's module re-exports
 * the page from the module, which then loads whole. Gives each printed path's source module.
 */
function printRouteModules(
  linked: Map<string, EmittedModule>,
  routeModules: ReadonlyMap<string, RouteModule>,
): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  const bySource = new Map<string, [string, RouteModule][]>();
  for (const entry of routeModules) bySource.set(entry[1].source, [...bySource.get(entry[1].source) ?? [], entry]);

  for (const [source, pages] of bySource) {
    const printed = linked.get(source);
    if (printed === undefined) continue;
    const { sharedPath, droppable } = pages[0]![1];
    const trees = routeModuleTrees(printed.tree, pages.map(([, page]) => page.exportName), relativeModule(source, sharedPath, true), droppable);
    // The trees share the module's nodes, and printing changes nodes in place (a specifier
    // resolved for one would be resolved already for the next): each is printed from its own copy.
    for (const [path, { exportName }] of pages) {
      const page = trees?.pages.get(exportName);
      const tree = page === undefined ? reexportTree(printed.tree, exportName, relativeModule(path, source, true)) : copy(page);
      linked.set(path, { module: printed.module, tree });
      sources.set(path, source);
    }
    if (trees?.shared != null) {
      linked.set(sharedPath, { module: printed.module, tree: copy(trees.shared) });
      sources.set(sharedPath, source);
    }
  }
  return sources;
}

/**
 * A module route copies load only for what it does as it loads is printed in two: its load twin,
 * with the declarations that do something, and the module, importing them back
 * (`features/routes/load-twin.ts`). When compiling changed what allowed that, the twin loads the
 * whole module, as the copies did before.
 */
function printLoadTwins(linked: Map<string, EmittedModule>, twins: ReadonlyMap<string, LoadTwin>): void {
  for (const [path, { source, names, after }] of twins) {
    // A module with exports only the compiler reads prints its code beside its public facade
    // (`link/modules.ts`), which only re-exports: the twin splits the code.
    const code = linked.get(source)?.implementation ?? source;
    const printed = linked.get(code);
    if (printed === undefined) continue;
    const trees = after === null ? null : loadTwinTrees(printed.tree, names, relativeModule(code, path, true), after);
    if (trees !== null) linked.set(code, { module: printed.module, tree: trees.module });
    linked.set(path, { module: printed.module, tree: trees?.twin ?? wholeTwin(printed.tree, relativeModule(path, source, true)) });
  }
}

/** Each pure barrel's names (`options.pureBarrels`), read before any tree is printed. */
function pureBarrels(
  linked: ReadonlyMap<string, { readonly tree: Extract<Node, { type: 'Program' }> }>,
  known: ReadonlySet<string>,
  options: CompileModulesOptions,
): Barrels {
  const barrels = new Map<string, ReadonlyMap<string, BarrelExport>>();
  for (const path of options.pureBarrels ?? []) {
    const tree = linked.get(path)?.tree;
    const names = tree === undefined ? null : barrelExports(tree, path, known);
    if (names !== null) barrels.set(path, names);
  }
  return barrels;
}

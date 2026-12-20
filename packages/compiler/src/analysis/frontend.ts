/** Shared frontend order for production compilation and read-only inspection. */
import { parseModule, type ParsedModule } from '../core/parse';
import { authoredError } from '../core/parse/languages';
import { resolve } from '../core/resolve';
import { classifyGraph } from '../core/graph/classify';
import { lowerRoutes, type LoadTwin, type PrintedRouteSplit, type RouteModule } from '../features/routes';
import type { CompileModulesOptions } from '../options';

const NO_SPLITS: ReadonlyMap<string, readonly PrintedRouteSplit[]> = new Map();

export function analyzeFrontend(
  modules: Readonly<Record<string, string>>,
  options: CompileModulesOptions,
  parseCache?: Map<string, { readonly source: string; readonly module: ParsedModule }>,
) {
  let parsed = Object.entries(modules).map(([path, source]) => {
    const cached = parseCache?.get(path);
    if (cached !== undefined && cached.source === source) return cached.module;
    const result = parseModule(path, source, options.languages, options.runtimePath);
    parseCache?.set(path, { source, module: result });
    return result;
  });
  try {
    let resolved = resolve(parsed, options);

    // Routes join across modules, so they lower on a first analysis (`features/routes/`).
    const routed = lowerRoutes(parsed, resolved, options);
    if (routed !== null) {
      parsed = routed.parsed;
      resolved = resolve(parsed, options);
    }

    const graph = classifyGraph(resolved);

    // The imports that load with their routes, which printing removes (`features/routes/split.ts`).
    const routeSplits = routed?.splits ?? NO_SPLITS;
    const routeComponents: ReadonlyMap<string, string> = routed?.components ?? new Map();
    const routePatterns: readonly string[] = routed?.patterns ?? [];
    const routeLoads: ReadonlyMap<string, readonly string[]> = routed?.loads ?? new Map();
    // A module of several route pages, printed once per page (`features/routes/route-modules.ts`).
    const routeModules: ReadonlyMap<string, RouteModule> = routed?.modules ?? new Map();
    // A module their copies load only for what it does as it loads, printed in two (`features/routes/load-twin.ts`).
    const loadTwins: ReadonlyMap<string, LoadTwin> = routed?.twins ?? new Map();
    return { resolved, graph, routeSplits, routeComponents, routePatterns, routeLoads, routeModules, loadTwins };
  } catch (error) {
    // A module a source language wrote reports its errors where the author wrote them.
    const texts = parsed.map((module) => ({ path: module.path, analyzed: module.source, authored: module.authored, origin: module.origin }));
    throw authoredError(error, texts, options.languages);
  }
}

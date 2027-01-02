/**
 * Routes (`wiki/compiler/routes.md`): `route="…"` regions, `route-to` links and the route table,
 * lowered to ordinary JSX and module code before the program is analyzed.
 *
 * Joining routes needs the whole program (which component a tag names, across modules), so this
 * runs on a first analysis. The lowered text is then analyzed again, as if it had been written;
 * a program without routes is analyzed once.
 */
import type { ParsedModule } from '../../core/parse';
import { is } from 'yuku/utils';
import { composeOrigins } from '../../core/parse/text-edits';
import type { Module, Resolved } from '../../core/resolve';
import { findAll, pathOf } from '../../core/syntax';
import type { CompileModulesOptions } from '../../options';
import { programComponents } from '../../core/graph/classify';
import { collectRoutes, mayHaveRoutes, type RouteTemplate } from './collect';
import { buildRouteGraph, type RouteGraph, type RouteInstance } from './graph';
import { lowerRouteModules } from './lower';
import { planRouteSplits, type PrintedRouteSplit, type RouteSplit } from './split';
import { planRouteModules, type RouteModule } from './route-modules';
import type { LoadTwin } from './load-twin';

export { splitRouteImports, type PrintedRouteSplit } from './split';
export { reexportTree, routeModuleTrees, type RouteModule, type RouteModuleTrees } from './route-modules';
export { loadTwinTrees, wholeTwin, type LoadTwin } from './load-twin';

/** The program with its routes lowered, and the imports its printed modules split (`split.ts`). */
export interface RoutedProgram {
  readonly parsed: ParsedModule[];
  /** By the importer's path. */
  readonly splits: ReadonlyMap<string, readonly PrintedRouteSplit[]>;
  /**
   * Each split component's key (`./Profile.tsx#Profile`) and the module its route loads: the one
   * that holds it, or its route module. A tool maps the module to the styles its chunk loads, for
   * the server to link (`wiki/compiler/routes.md`, "A lazy route's styles").
   */
  readonly components: ReadonlyMap<string, string>;
  /** The route modules to print, by path (`route-modules.ts`). */
  readonly modules: ReadonlyMap<string, RouteModule>;
  /** The load twins their copies import, by path (`load-twin.ts`). */
  readonly twins: ReadonlyMap<string, LoadTwin>;
  /**
   * Every full pattern the program routes (`/profile/:name`), sorted and once each. A tool writes
   * them as `.auwla/routes.d.ts`, which types `route-to` and `navigate` (`wiki/compiler/routes.md`,
   * "Route types").
   */
  readonly patterns: readonly string[];
  /**
   * The split components (`components`' keys) each full pattern loads before it shows: its own
   * route element's and those of the routes around it. Every pattern is listed, with none when
   * its page loads nothing more. The build report sums each route's chunks from it
   * (`project/report.ts`).
   */
  readonly loads: ReadonlyMap<string, readonly string[]>;
}

function importsScrollRestoration(module: Module): boolean {
  return module.program.body.some(statement => {
    if (is.ExportNamedDeclaration(statement) && statement.source?.value === '@auwla/router') {
      return statement.specifiers.some(specifier =>
        is.Identifier(specifier.local) && specifier.local.name === 'ScrollRestoration');
    }

    if (!is.ImportDeclaration(statement) || statement.source.value !== '@auwla/router') {
      return false;
    }

    return statement.specifiers.some(specifier => {
      if (is.ImportSpecifier(specifier)) {
        return is.Identifier(specifier.imported) && specifier.imported.name === 'ScrollRestoration';
      }
      if (is.ImportNamespaceSpecifier(specifier)) {
        return findAll(module.program, 'JSXMemberExpression').some(tag =>
          is.JSXIdentifier(tag.object) && tag.object.name === specifier.local.name && tag.property.name === 'ScrollRestoration');
      }
      return false;
    });
  });
}

/** The modules with their routes lowered, or null when the program has none. */
export function lowerRoutes(parsed: readonly ParsedModule[], resolved: Resolved, options: CompileModulesOptions): RoutedProgram | null {
  if (!resolved.modules.some((entry) => mayHaveRoutes(entry.module.source))) return null;

  const components = programComponents(resolved);
  const collected = resolved.modules.map((entry) => collectRoutes(entry, components));
  if (collected.every((entry) => entry.templates.length === 0 && entry.links.length === 0 && entry.preparations.length === 0)) {
    return null;
  }

  const graph = buildRouteGraph(collected);
  const links = collected.flatMap((entry) => entry.links);
  const routeModules = planRouteModules(planRouteSplits(graph, resolved.modules, options, components), resolved.modules, options);
  const splits = routeModules.splits;
  const modulesForLowering = resolved.modules.map((entry) => entry.module);
  const scrollScopes = modulesForLowering.some(importsScrollRestoration);
  const lowered = lowerRouteModules(graph, links, modulesForLowering, splits, options, scrollScopes);

  const modules = parsed.map((input) => {
    const entry = resolved.modules.find((candidate) => candidate.path === input.path);
    const text = entry === undefined ? undefined : lowered.texts.get(entry.module);
    if (entry === undefined || text === undefined) return input;
    // The analyzed text already settles `import x = require()`, and keeps the ambient imports
    // appended to it (`core/resolve/`), so analyzing it again adds neither twice. Its origin
    // leads back to the authored text through that analysis.
    return { ...input, source: text.text, origin: composeOrigins(text.origin, entry.origin), requireImports: [] };
  });
  const splitComponents = new Map(splits.map((split) => [split.key, split.loadPath ?? pathOf(split.target)]));
  const patterns = [...new Set(graph.instances.map((instance) => instance.fullPattern))].sort();
  return {
    parsed: modules, splits: lowered.splits, components: splitComponents, modules: routeModules.modules,
    twins: routeModules.twins, patterns, loads: routeLoads(graph, splits),
  };
}

/**
 * What each full pattern loads: the split components of its route and of every route around it,
 * since a nested route shows inside its parent's page (`RoutedProgram.loads`).
 */
function routeLoads(graph: RouteGraph, splits: readonly RouteSplit[]): Map<string, readonly string[]> {
  const keysOf = new Map<RouteTemplate, string[]>();
  for (const split of splits) {
    for (const template of split.templates) keysOf.set(template, [...keysOf.get(template) ?? [], split.key]);
  }
  const byId = new Map(graph.instances.map((instance) => [instance.id, instance]));

  const loads = new Map<string, Set<string>>();
  for (const instance of graph.instances) {
    const keys = loads.get(instance.fullPattern) ?? new Set<string>();
    for (let at: RouteInstance | undefined = instance; at !== undefined; at = at.parentId === undefined ? undefined : byId.get(at.parentId)) {
      for (const key of keysOf.get(at.template) ?? []) keys.add(key);
    }
    loads.set(instance.fullPattern, keys);
  }
  return new Map([...loads].sort(([a], [b]) => a.localeCompare(b)).map(([pattern, keys]) => [pattern, [...keys].sort()]));
}

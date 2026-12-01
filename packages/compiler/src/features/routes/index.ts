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
import { collectRoutes, mayHaveRoutes } from './collect';
import { buildRouteGraph } from './graph';
import { lowerRouteModules } from './lower';
import { planRouteSplits, type PrintedRouteSplit } from './split';

export { splitRouteImports, type PrintedRouteSplit } from './split';

/** The program with its routes lowered, and the imports its printed modules split (`split.ts`). */
export interface RoutedProgram {
  readonly parsed: ParsedModule[];
  /** By the importer's path. */
  readonly splits: ReadonlyMap<string, readonly PrintedRouteSplit[]>;
  /**
   * Each split component's key (`./Profile.tsx#Profile`) and the module that holds it. A tool maps
   * the module to the styles its chunk loads, for the server to link (`wiki/compiler/routes.md`,
   * "A lazy route's styles").
   */
  readonly components: ReadonlyMap<string, string>;
  /**
   * Every full pattern the program routes (`/profile/:name`), sorted and once each. A tool writes
   * them as `.auwla/routes.d.ts`, which types `route-to` and `navigate` (`wiki/compiler/routes.md`,
   * "Route types").
   */
  readonly patterns: readonly string[];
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
  const splits = planRouteSplits(graph, resolved.modules, options);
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
  const splitComponents = new Map(splits.map((split) => [split.key, pathOf(split.target)]));
  const patterns = [...new Set(graph.instances.map((instance) => instance.fullPattern))].sort();
  return { parsed: modules, splits: lowered.splits, components: splitComponents, patterns };
}

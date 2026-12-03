/**
 * The stylesheets a program imports (`import './app.css'`), in the order a browser applies them
 * (`wiki/compiler/project.md`, "Build-time page").
 *
 * A bundler gives the page the CSS its modules import, in the order the modules run: each module
 * after the modules it imports, and its own imports in the order written. A page with no script
 * still needs that CSS, so it gets a `<link>` for each, in the same order (`page.ts`).
 */
import { importCandidates, isStylesheet } from '../core/resolve/imports';
import { importSpecifiers, type CollectedModule } from './collect';

/** Whether a project path names a stylesheet. */
export function isStylesheetPath(path: string): boolean {
  return isStylesheet(path);
}

/**
 * Project paths of the stylesheets `entries` import, directly or through modules, in order. A
 * module in `skip` is not entered.
 */
export function stylesheetsOf(
  entries: readonly string[],
  modules: ReadonlyMap<string, CollectedModule>,
  skip: ReadonlySet<string> = new Set(),
): string[] {
  const stylesheets: string[] = [];
  const seen = new Set<string>();

  const visit = (path: string): void => {
    if (seen.has(path) || skip.has(path)) return;
    seen.add(path);
    const module = modules.get(path);
    if (module === undefined) return;
    for (const [specifier, target] of module.imports) {
      if (target !== false) {
        visit(target);
        continue;
      }
      // Generated paths and hosts without asset resolution can still name CSS relative to the module.
      const stylesheet = module.stylesheets?.get(specifier) ?? importCandidates(specifier, path)?.[0];
      if (stylesheet !== undefined && isStylesheetPath(stylesheet) && !seen.has(stylesheet)) {
        seen.add(stylesheet);
        stylesheets.push(stylesheet);
      }
    }
  };

  for (const entry of entries) visit(entry);
  return stylesheets;
}

/**
 * The stylesheets each route component that loads with its route brings, by its key
 * (`CompiledProject.routeComponents`): those its module reaches that the rest of the program does
 * not. A browser gets them with the route's chunk; a page the server renders for that route links
 * them in its head, in development as in a build (`@auwla/server`, `route-styles.ts`), so
 * another route's styles never apply to it. Undefined when no route component brings one.
 */
export function routeStylesheetsOf(
  entries: readonly string[],
  collected: ReadonlyMap<string, CollectedModule>,
  routeComponents: Readonly<Record<string, string>> | undefined,
  output: Readonly<Record<string, string>> = {},
): Record<string, string[]> | undefined {
  if (routeComponents === undefined) return undefined;
  const modules = withRouteModules(collected, routeComponents, output);
  const lazy = new Set(Object.values(routeComponents));
  // The program as written imports a module of route pages, which loads only as its pages' copies.
  const sources = Object.keys(routeComponents).map((key) => key.slice(0, key.lastIndexOf('#')));
  const eager = new Set(stylesheetsOf(entries, modules, new Set([...lazy, ...sources])));

  const byComponent: Record<string, string[]> = {};
  for (const [key, module] of Object.entries(routeComponents)) {
    // Another route component this one imports loads with its own route.
    const others = new Set([...lazy].filter((path) => path !== module));
    const own = stylesheetsOf([module], modules, others).filter((stylesheet) => !eager.has(stylesheet));
    if (own.length > 0) byComponent[key] = own;
  }
  return Object.keys(byComponent).length === 0 ? undefined : byComponent;
}

/**
 * The modules with the compiler's route modules among them (`features/routes/route-modules.ts`):
 * a page's copy of its module (`./Pages.aw-Board.tsx`) and the module its pages share are no
 * authored file, so each is read from its output, which imports a subset of what its source does,
 * by the same specifiers, or the shared module beside it. The source is the module the route
 * component's key names (`./Pages.tsx#Board`). Each page brings only the styles its copy imports.
 * A module's load twin (`./ui/Price.aw-0load.tsx`, `features/routes/load-twin.ts`) is read the
 * same way, against its own module (`./ui/Price.tsx`), which may lie in another folder.
 */
/** A module the compiler printed beside its source: `./Pages.aw-0shared.tsx` → `./Pages.tsx`. */
const GENERATED = /\.aw-[\w$]+(\.[^./]+)$/;

function withRouteModules(
  collected: ReadonlyMap<string, CollectedModule>,
  routeComponents: Readonly<Record<string, string>>,
  output: Readonly<Record<string, string>>,
): ReadonlyMap<string, CollectedModule> {
  let modules: Map<string, CollectedModule> | null = null;
  const add = (path: string, source: CollectedModule): void => {
    const text = output[path];
    if (modules?.has(path) || collected.has(path) || text === undefined) return;
    modules ??= new Map(collected);
    const imports = new Map<string, string | false>();
    const generated: string[] = [];
    for (const specifier of importSpecifiers(path, text)) {
      const authored = source.imports.get(specifier);
      if (authored !== undefined) {
        imports.set(specifier, authored);
        continue;
      }
      // Printed relative to the copy, which sits beside its source: an alias (`~/Table`) as
      // `./Table.tsx` (review 2026-12-03), or the shared module, which is generated too.
      const candidates = importCandidates(specifier, path) ?? [];
      const module = candidates.find((candidate) => collected.has(candidate));
      const beside = module === undefined ? candidates.find((candidate) => candidate in output) : undefined;
      imports.set(specifier, module ?? beside ?? false);
      if (beside !== undefined) generated.push(beside);
    }
    modules.set(path, { path, text, imports, ...(source.stylesheets === undefined ? {} : { stylesheets: source.stylesheets }) });
    for (const next of generated) add(next, collected.get(next.replace(GENERATED, '$1')) ?? source);
  };
  for (const [key, path] of Object.entries(routeComponents)) {
    const source = collected.get(key.slice(0, key.lastIndexOf('#')));
    if (source !== undefined) add(path, source);
  }
  return modules ?? collected;
}

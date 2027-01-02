/**
 * Lazy route chunks (`wiki/compiler/routes.md`, "Lazy route chunks"). In a client build, a
 * component imported only to be shown by routes loads with its route, not with the page:
 *
 *     import { Profile } from './Profile';      →   (gone)
 *     <Profile route="/p/:id" />                →   createCompiledValue($readRouteComponent("./Profile.tsx#Profile"), …)
 *
 * and the route's table entry says how to load it:
 *
 *     metadata: { componentKey: "./Profile.tsx#Profile", moduleLoader: () => import("./Profile.tsx").then((m) => [m["Profile"]]) }
 *
 * A route that shows one of several pages, such as a sign-in page to some, loads each of them: its
 * first is written as above, and the others in a list beside it, `also: [{ componentKey, moduleLoader }]`.
 *
 * The bundler splits at the `import()`. The router (`router/src/route-modules.ts`) runs the loader
 * before a navigation to the route commits, and before the first mount when the first route needs
 * it (`lower.ts`), and registers the component it resolves to under the key, so
 * `readRouteComponent` always finds the component.
 *
 * The program is analyzed with the static import in place, so the component compiles exactly as
 * an eager one would; only the printed importer loses the import (`splitRouteImports`).
 */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Binding, Module, ResolvedModule } from '../../core/resolve';
import { isNamespaceImport, pathOf } from '../../core/syntax';
import { expression, stringLiteral } from '../../core/emit/quote';
import type { CompileModulesOptions } from '../../options';
import type { FunctionNode } from '../../core/resolve/functions';
import type { RouteTemplate } from './collect';
import type { RouteGraph, RouteInstance } from './graph';

/** One import that loads with its routes instead of with the page. */
export interface RouteSplit {
  /** The module that imports the component, and the name it imports it by. */
  readonly importer: Module;
  readonly local: string;
  /** The module the import names, and the name it takes from it (`default` for a default import). */
  readonly target: Module;
  readonly exportName: string;
  /** The router's key for the loaded component: the target's path and the export's name. */
  readonly key: string;
  /** The route elements whose page it is; each one's table entries load it. */
  readonly templates: readonly RouteTemplate[];
  /**
   * The module its loader imports, when the target is printed once per route page
   * (`route-modules.ts`). Without it, the loader imports the target.
   */
  readonly loadPath?: string;
}

/** What the printed importer needs: `local` becomes `reader(key)`, and its import goes. */
export interface PrintedRouteSplit {
  readonly local: string;
  readonly key: string;
  /** The importer's local name for the router's `readRouteComponent`. */
  readonly reader: string;
}

type Import = Module['imports'][number];

/**
 * The imports to split. An import is split when all of these hold:
 *
 * - the build is the browser's (`routedEnvironment: 'client'`). A server keeps every import:
 *   it renders whichever route a request asks for at once. A server build still plans the same
 *   splits, only to name each split component in its route table (`componentKey`), so it can link
 *   the styles of the route it rendered (`lower.ts`, `#metadata`);
 * - it imports one name (not a namespace) from a module of the program;
 * - every use of that name in the importer is a page of a route (`PageUses`). Any other use (a
 *   call, an element no route shows, an export) needs the component before its route is chosen;
 * - no other binding of the importer has the same name, since the printed module is changed by
 *   name (`splitRouteImports`);
 * - no static import from an entry reaches the target except through split imports. Splitting a
 *   module the page loads anyway would only add a wait.
 */
export function planRouteSplits(
  graph: RouteGraph,
  modules: readonly ResolvedModule[],
  options: CompileModulesOptions,
  components: ReadonlySet<FunctionNode>,
): RouteSplit[] {
  if (options.routedEnvironment === undefined) return [];

  const pages = new PageUses(graph, components);
  const candidates = new Map<Import, RouteSplit>();
  // What routes show is written in the modules that hold them.
  for (const module of new Set(graph.templates.map((template) => template.module))) {
    for (const imported of module.imports) {
      const binding = imported.local;
      if (binding === null || imported.kind !== 'named' || imported.typeOnly || isNamespaceImport(imported)) continue;
      const target = imported.resolvedFile;
      if (target === null || isShadowed(module, binding)) continue;
      const templates = pages.routesOf(module, binding);
      if (templates === null || templates.length === 0) continue;

      const exportName = imported.name ?? 'default';
      candidates.set(imported, {
        importer: module, local: binding.name, target, exportName, key: `${target.path}#${exportName}`, templates,
      });
    }
  }
  if (candidates.size === 0) return [];

  const eager = eagerModules(modules, rootsOf(graph, modules, options), new Set(candidates.keys()));
  return [...candidates.values()].filter((split) => !eager.has(pathOf(split.target)));
}

/**
 * Which routes a component is a page of. It is one where it has the route itself, and where
 * nothing but components stand between the route and it:
 *
 *     <Inbox route="/inbox" />
 *     <SignedIn route="/inbox"><Inbox /></SignedIn>
 *     const InboxRoute = ({ user }) => user === null ? <SignIn /> : <Inbox user={user} />;
 *     <InboxRoute route="/inbox" user={user} />
 *
 * In `<main route="/"><Hero /></main>` the page is written out here, and `Hero` is a part of it: its
 * elements load with this module, so `Hero` in a file of its own would only come later than they do.
 */
class PageUses {
  readonly #templates: ReadonlyMap<Node, RouteTemplate>;
  /** The components being looked at, so one that shows itself is not followed in circles. */
  readonly #open = new Set<Binding>();

  constructor(private readonly graph: RouteGraph, private readonly components: ReadonlySet<FunctionNode>) {
    this.#templates = new Map(graph.templates.map((template) => [template.element, template]));
  }

  /** The routes that show the component `binding` names, or null when anything else uses it too. */
  routesOf(module: Module, binding: Binding): RouteTemplate[] | null {
    if (this.#open.has(binding)) return null;
    this.#open.add(binding);
    const routes = new Set<RouteTemplate>();
    try {
      for (const reference of binding.references) {
        if (reference.inTypePosition) continue;
        const shown = this.#routesShowing(module, reference.node);
        if (shown === null) return null;
        for (const route of shown) routes.add(route);
      }
    } finally {
      this.#open.delete(binding);
    }
    return this.graph.templates.filter((template) => routes.has(template));
  }

  /** The routes whose page the use at `name` is; null when it is no page. */
  #routesShowing(module: Module, name: Node): readonly RouteTemplate[] | null {
    const tag = module.parentOf(name);
    if (!is.JSXIdentifier(name) || !(is.JSXOpeningElement(tag) || is.JSXClosingElement(tag))) return null;
    const element = module.parentOf(tag)!;
    const direct = this.#templates.get(element);
    if (direct !== undefined) return [direct];

    for (let at = module.parentOf(element); at !== null; at = module.parentOf(at)) {
      if (is.JSXElement(at)) {
        const around = at.openingElement.name;
        if (is.JSXIdentifier(around) && /^[a-z]/.test(around.name)) return null;
        const template = this.#templates.get(at);
        if (template !== undefined) return this.#alwaysShown(template) ? null : [template];
      } else if (is.Function(at) && this.components.has(at as FunctionNode)) {
        const component = ownName(module, at as FunctionNode);
        const routes = component === null ? null : this.routesOf(module, component);
        return routes === null || routes.some((route) => this.#alwaysShown(route)) ? null : routes;
      }
    }
    return null;
  }

  /** Whether every page has this route around it, such as the app's own layout: its parts are needed at once. */
  #alwaysShown(template: RouteTemplate): boolean {
    const byId = new Map(this.graph.instances.map((instance) => [instance.id, instance]));
    return this.graph.instances.every((instance) => {
      for (let at: RouteInstance | undefined = instance; at !== undefined; at = at.parentId === undefined ? undefined : byId.get(at.parentId)) {
        if (at.template === template) return true;
      }
      return false;
    });
  }
}

/** The name a component has in its module alone; null for one that other modules can use, or that has none. */
function ownName(module: Module, fn: FunctionNode): Binding | null {
  const parent = module.parentOf(fn);
  const isDeclared = is.FunctionDeclaration(fn);
  const name = isDeclared ? fn.id : is.VariableDeclarator(parent) && is.Identifier(parent.id) ? parent.id : null;
  const statement = isDeclared ? fn : module.parentOf(parent ?? fn);
  if (name == null || statement === null) return null;
  const around = module.parentOf(statement);
  if (is.ExportNamedDeclaration(around) || is.ExportDefaultDeclaration(around)) return null;
  return module.bindingOf(name);
}

/** Whether another binding of the module has the same name. */
function isShadowed(module: Module, binding: Binding): boolean {
  return module.bindings.some((other) => other !== binding && other.name === binding.name);
}

/**
 * Where loading starts: the entries the caller named, modules nothing imports, and the modules of
 * root components (`graph.ts`), which install the table and so always load.
 */
function rootsOf(graph: RouteGraph, modules: readonly ResolvedModule[], options: CompileModulesOptions): Set<string> {
  const roots = new Set<string>(options.entries ?? []);

  const imported = new Set<string>();
  for (const { module } of modules) {
    for (const target of staticTargets(module, new Set())) imported.add(target);
  }
  for (const { path } of modules) {
    if (!imported.has(path)) roots.add(path);
  }

  for (const template of graph.templates) {
    if (graph.roots.has(template.owner)) roots.add(pathOf(template.module));
  }
  for (const call of graph.calls) {
    if (call.owner !== null && graph.roots.has(call.owner)) roots.add(pathOf(call.module));
  }
  return roots;
}

/** The modules a page loads before any route is chosen: reached from the roots by static imports. */
function eagerModules(modules: readonly ResolvedModule[], roots: ReadonlySet<string>, lazy: ReadonlySet<Import>): Set<string> {
  const byPath = new Map(modules.map((entry) => [entry.path, entry.module]));
  const eager = new Set<string>();
  const pending = [...roots];

  while (pending.length > 0) {
    const path = pending.pop()!;
    if (eager.has(path)) continue;
    eager.add(path);
    const module = byPath.get(path);
    if (module !== undefined) pending.push(...staticTargets(module, lazy));
  }
  return eager;
}

/** The program modules `module` loads with itself: its value imports and re-exports, less `lazy`. */
function staticTargets(module: Module, lazy: ReadonlySet<Import>): string[] {
  const targets: string[] = [];
  for (const imported of module.imports) {
    if (imported.typeOnly || imported.kind === 'dynamic' || imported.kind === 'augmentation' || lazy.has(imported)) continue;
    if (imported.resolvedFile !== null) targets.push(pathOf(imported.resolvedFile));
  }
  for (const exported of module.exports) {
    if (exported.typeOnly || exported.resolvedFile === null) continue;
    targets.push(pathOf(exported.resolvedFile));
  }
  return targets;
}

type Program = Extract<Node, { type: 'Program' }>;

/**
 * In a printed importer: drop each split import, and read the component from the router where
 * the module used the import (`createCompiledValue(Profile, …)` → `…($readRouteComponent(key), …)`).
 * The component is read each time a route shows it, so a hot update's new definition is the one
 * shown. A declaration left with no names goes whole, so the target module is not loaded with
 * this one.
 */
export function splitRouteImports(tree: Program, splits: readonly PrintedRouteSplit[]): void {
  const byLocal = new Map(splits.map((split) => [split.local, split]));

  tree.body = tree.body.filter((statement) => {
    if (!is.ImportDeclaration(statement)) return true;
    const kept = statement.specifiers.filter((specifier) => !byLocal.has(specifier.local.name));
    if (kept.length === statement.specifiers.length) return true;
    statement.specifiers = kept;
    return kept.length > 0;
  }) as typeof tree.body;

  walk(tree, {
    Identifier(node, ctx) {
      const split = byLocal.get(node.name);
      if (split === undefined) return;
      const parent = ctx.parent;
      // A name in a key position (`x.Profile`, `{ Profile: … }`) is not a use of the import.
      if (is.MemberExpression(parent) && ctx.key === 'property' && !parent.computed) return;
      // A shorthand `{ Profile }` keeps its key and has its value replaced, as `{ Profile: … }`.
      if (is.Property(parent) && ctx.key === 'key' && !parent.computed) return;
      if (is.Property(parent) && parent.shorthand) parent.shorthand = false;
      ctx.replace(expression('$$reader($$key)', { reader: split.reader, key: stringLiteral(split.key) }));
      ctx.skip();
    },
  });
}

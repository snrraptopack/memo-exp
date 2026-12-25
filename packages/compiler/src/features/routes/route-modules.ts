/**
 * Route modules (`wiki/compiler/routes.md`, "Route modules"). A bundler splits chunks at modules,
 * never inside one, so a module exporting several lazy route pages loads all of them with any one:
 * Triaxis's `DeskRoutes.auwla` exports `/desk`, `/desk/drafts`, `/desk/analyses/:id` and
 * `/desk/payments`, and opening `/desk` downloaded the analysis editor too.
 *
 * In a production browser build such a module is printed once per route page as well, each copy
 * keeping one export and only the code it uses, and each route loads its own:
 *
 *     ./src/desk/DeskRoutes.aw-AnalystDesk.auwla     AnalystDesk, its boards, nothing else
 *     ./src/desk/DeskRoutes.aw-PaymentsPage.auwla    PaymentsPage, …
 *
 * The router's key stays the module's own (`./src/desk/DeskRoutes.auwla#AnalystDesk`), so the
 * server, which renders the module as written, names the same component.
 *
 * A module is split only when copying it changes nothing a program can see (`separable`): nothing
 * but route loaders imports it, and its top level only declares (imports, functions, types,
 * constants holding a literal or a function, its stylesheet). Module state (`let`, an object, a
 * call) or a statement that does something when the module loads would run once per copy, so such
 * a module stays one chunk.
 *
 * Two more things a program can see are kept as the module had them (`routeModuleTrees`):
 *
 * - **What loads first.** A copy leaves out an import it reads nothing from when that module only
 *   declares, and imports in its place what loading it did: the modules beneath it that do
 *   something and its stylesheets (`load-effects.ts`). Otherwise the copy still
 *   imports it, with no names, where the module did, so `./Init` runs before either page renders.
 * - **One function, one object.** A function or class that several pages use is printed once, in
 *   the module's shared copy (`./src/desk/DeskRoutes.aw-0shared.auwla`), which the pages import.
 *   Each page holding a copy of its own would give a registry or a cache keyed by it two objects.
 */
import { b, walk, type ImportAttribute, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module, ResolvedModule } from '../../core/resolve';
import { copy } from '../../core/emit/copy';
import { stringLiteral } from '../../core/emit/quote';
import { pathOf } from '../../core/syntax';
import type { CompileModulesOptions } from '../../options';
import { frameworkQuiet, loadEffects, type DroppableImports, type LoadEffects, type LoadTwin } from './load-effects';
import type { RouteSplit } from './split';

type Program = Extract<Node, { type: 'Program' }>;
type Statement = Program['body'][number];

/** A route module to print: the module it copies, and the one export it keeps. */
export interface RouteModule {
  readonly source: string;
  readonly exportName: string;
  /** Where what several of the module's pages use is printed once, beside its copies. */
  readonly sharedPath: string;
  /**
   * The specifiers of the module's imports that a copy reading none of their names leaves out,
   * modules that do nothing as they load, each with the stylesheets the copy imports instead.
   */
  readonly droppable: DroppableImports;
}

/**
 * The splits with their `loadPath`, where a module's route pages each get their own module, and
 * those modules by path, with the load twins their copies import (`load-twin.ts`). A module a dev
 * build compiles stays whole: hot replacement swaps modules by path, and the dev server needs no
 * chunks.
 */
export function planRouteModules(
  splits: readonly RouteSplit[],
  modules: readonly ResolvedModule[],
  options: CompileModulesOptions,
): { readonly splits: RouteSplit[]; readonly modules: ReadonlyMap<string, RouteModule>; readonly twins: ReadonlyMap<string, LoadTwin> } {
  const printed = new Map<string, RouteModule>();
  if (options.routedEnvironment !== 'client' || options.hot === true) return { splits: [...splits], modules: printed, twins: new Map() };

  const byTarget = new Map<string, RouteSplit[]>();
  for (const split of splits) {
    const path = pathOf(split.target);
    byTarget.set(path, [...byTarget.get(path) ?? [], split]);
  }

  const occupied = new Set(modules.map((entry) => entry.path));
  const loadPaths = new Map<string, string>();
  let effects: LoadEffects | null = null;
  for (const [path, targetSplits] of byTarget) {
    const exportNames = new Set(targetSplits.map((split) => split.exportName));
    if (exportNames.size < 2) continue;
    const target = targetSplits[0]!.target;
    if (!onlyLoadedByRoutes(target, targetSplits, modules) || !separable(target)) continue;
    // `0load` starts with a digit too, and a module with a twin has no copies: it does something as it loads.
    effects ??= loadEffects(modules, options, (source) => routeModulePath(source, '0load', occupied));
    const droppable = effects.droppableImports(target);
    // `0shared` starts with a digit, so no export is ever named it.
    const sharedPath = routeModulePath(path, '0shared', occupied);
    for (const exportName of exportNames) {
      if (!/^[A-Za-z_$][\w$]*$/.test(exportName)) continue;
      const loadPath = routeModulePath(path, exportName, occupied);
      loadPaths.set(`${path}#${exportName}`, loadPath);
      printed.set(loadPath, { source: path, exportName, sharedPath, droppable });
    }
  }

  return {
    splits: splits.map((split) => {
      const loadPath = loadPaths.get(split.key);
      return loadPath === undefined ? split : { ...split, loadPath };
    }),
    modules: printed,
    twins: effects?.twins() ?? new Map(),
  };
}

/** `./src/desk/DeskRoutes.auwla` and `AnalystDesk` → `./src/desk/DeskRoutes.aw-AnalystDesk.auwla`. */
function routeModulePath(path: string, exportName: string, occupied: Set<string>): string {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  const extension = dot > 0 ? file.slice(dot) : '';
  const base = path.slice(0, path.length - extension.length);
  let candidate = `${base}.aw-${exportName}${extension}`;
  for (let index = 2; occupied.has(candidate); index++) candidate = `${base}.aw-${exportName}${index}${extension}`;
  occupied.add(candidate);
  return candidate;
}

/**
 * Whether every import of `target` in the program is one of its route splits: no other module
 * imports it statically or dynamically, takes its namespace or re-exports it. Otherwise the
 * module would load whole beside its copies.
 */
function onlyLoadedByRoutes(target: Module, splits: readonly RouteSplit[], modules: readonly ResolvedModule[]): boolean {
  const routed = new Set(splits.map((split) => `${pathOf(split.importer)}\0${split.local}`));
  for (const { module, path } of modules) {
    for (const imported of module.imports) {
      if (imported.typeOnly || imported.resolvedFile !== target) continue;
      const local = imported.local?.name;
      if (local === undefined || !routed.has(`${path}\0${local}`)) return false;
    }
    for (const exported of module.exports) {
      if (!exported.typeOnly && exported.resolvedFile === target) return false;
    }
  }
  return true;
}

/**
 * Whether the module's top level only declares, so a copy of it behaves as the module does: an
 * import, a function, a type, or a `const` holding a literal or a function. A route page itself
 * is a function. Imports are fine anywhere: a module evaluates once, however many copies import it.
 *
 * Nothing may assign one of its top-level names (`common = other` inside a page): a name the
 * shared copy holds is imported, read-only, by the pages, and a page holding its own would change
 * only its own, where the module had one binding every page saw change.
 *
 * Not the rule of `load-effects.ts`, which looks alike and asks another question: whether loading
 * a module changes anything outside it. This one asks whether several copies of the module behave
 * as one. `const empty = {}` changes nothing as it loads, but two copies would hold two objects,
 * so it is quiet there and not separable here.
 */
function separable(module: Module): boolean {
  return module.program.body.every((statement) => separableStatement(statement)) && !rebindsTopLevel(module) && !callsEval(module);
}

/**
 * Whether the module calls `eval` directly, whose code can read any of the module's names: a copy
 * keeps only the names it can see read, so `eval('secret')` would find no `secret`.
 */
function callsEval(module: Module): boolean {
  // Any use of the global `eval`, not only `eval(…)`: `(eval)(…)` and `(eval as typeof eval)(…)`
  // are direct calls too (review 2026-12-03). An indirect `(0, eval)(…)` stays whole as well.
  return module.references.some((reference) => reference.binding == null && is.Identifier(reference.node) && reference.node.name === 'eval');
}

function rebindsTopLevel(module: Module): boolean {
  return module.references.some((reference) => {
    const binding = reference.isWrite ? reference.binding : null;
    return binding !== null && (binding.scope.kind === 'module' || binding.scope === module.rootScope);
  });
}

function separableStatement(statement: Statement | Node): boolean {
  switch (statement.type) {
    case 'ImportDeclaration':
    case 'EmptyStatement':
    case 'FunctionDeclaration':
    case 'TSTypeAliasDeclaration':
    case 'TSInterfaceDeclaration':
      return true;
    case 'VariableDeclaration': {
      const declaration = statement as Extract<Node, { type: 'VariableDeclaration' }>;
      return declaration.kind === 'const' && declaration.declarations.every((declarator) => {
        return is.Identifier(declarator.id) && declarator.init != null && constantValue(declarator.init);
      });
    }
    case 'ExportNamedDeclaration': {
      const exported = statement as Extract<Node, { type: 'ExportNamedDeclaration' }>;
      return exported.declaration == null || separableStatement(exported.declaration);
    }
    case 'ExportDefaultDeclaration': {
      const exported = statement as Extract<Node, { type: 'ExportDefaultDeclaration' }>;
      return exported.declaration.type === 'FunctionDeclaration';
    }
    default:
      return false;
  }
}

/**
 * A value a copy may hold: a primitive, which two copies can't tell apart, or a function, which
 * the shared copy holds once when several pages use it (`routeModuleTrees`).
 */
function constantValue(node: Node): boolean {
  if (is.Literal(node)) return !('regex' in node && node.regex != null);
  if (node.type === 'TemplateLiteral') return (node as { expressions: readonly Node[] }).expressions.length === 0;
  return node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression';
}

/** The trees a route module is printed as: one per page, and the shared one when pages share. */
export interface RouteModuleTrees {
  readonly pages: ReadonlyMap<string, Program>;
  readonly shared: Program | null;
}

/**
 * `tree`, a compiled module, printed once per page of `exportNames`: each copy exports its page
 * and keeps what it uses. A function or class two pages use, and what it uses, is the shared
 * tree's, which exports what the copies read and which they import from `sharedSpecifier`.
 *
 * A statement that only does something (`defineComponent(Page, …)`, a routed preparation's
 * registration) stays with the declarations it names: in the shared tree when they are its, in a
 * copy when it keeps them; registering a preparation twice stores the same definition. An import
 * keeps the names the tree reads. With none, it stays without names (it still loads first),
 * unless the module never read it as a value, which a TypeScript build leaves out anyway. A
 * module that does nothing as it loads (`droppable`) goes, its stylesheets imported in its place;
 * the framework's goes. That holds for a package's import too: without names it still loads
 * first. One with no names (a stylesheet) stays.
 *
 * Null when a page shared with another is a default export, which a copy can't name back: the
 * caller then keeps the module whole.
 */
export function routeModuleTrees(
  tree: Program,
  exportNames: readonly string[],
  sharedSpecifier: string,
  droppable: DroppableImports,
): RouteModuleTrees | null {
  const module = indexModule(tree);
  const { body } = module;

  // What each page reaches alone, and the functions and classes more than one page reaches.
  const roots = new Map(exportNames.map((name) => [name, body.flatMap((statement, index) => exportsName(statement, name) ? [index] : [])]));
  const users = new Map<number, number>();
  for (const name of exportNames) {
    for (const index of reach(module, roots.get(name)!, new Set()).kept) {
      if (holdsIdentity(body[index]!)) users.set(index, (users.get(index) ?? 0) + 1);
    }
  }
  const sharedRoots = [...users].filter(([, count]) => count > 1).map(([index]) => index);
  const shared = sharedRoots.length === 0 ? null : reach(module, sharedRoots, new Set());
  const held = new Set([...shared?.kept ?? []].filter((index) => !is.ImportDeclaration(body[index]!)));
  if ([...held].some((index) => body[index]!.type === 'ExportDefaultDeclaration')) return null;

  const needed = new Set<string>();
  const pages = new Map<string, Program>();
  for (const name of exportNames) {
    const page = reach(module, roots.get(name)!, held);
    keepEffects(module, page, held, false);
    for (const imported of page.imports) needed.add(imported);
    pages.set(name, { ...tree, body: pageBody(module, page, name, sharedSpecifier, droppable) });
  }
  if (shared === null) return { pages, shared: null };

  keepEffects(module, shared, new Set(), true);
  return { pages, shared: { ...tree, body: sharedBody(module, shared, needed, droppable) } };
}

/** A module's statements with what they declare and read, by top-level name. */
interface IndexedModule {
  readonly body: readonly Statement[];
  readonly declarations: readonly string[][];
  readonly owners: ReadonlyMap<string, readonly number[]>;
  /** Names its imports declare. */
  readonly imported: ReadonlySet<string>;
  /** The names each statement reads, types included: what a copy keeps beside it. */
  readonly references: readonly ReadonlySet<string>[];
  /** The names each statement reads as values, which a TypeScript build keeps an import for. */
  readonly valueReferences: readonly ReadonlySet<string>[];
  /** Names any statement but an import reads as a value: an import of none was erased from the module too. */
  readonly read: ReadonlySet<string>;
}

function indexModule(tree: Program): IndexedModule {
  const body = tree.body;
  const declarations = body.map(declaredNames);
  const owners = new Map<string, number[]>();
  declarations.forEach((names, index) => {
    for (const name of names) owners.set(name, [...owners.get(name) ?? [], index]);
  });
  const imported = new Set(body.flatMap((statement, index) => is.ImportDeclaration(statement) ? declarations[index]! : []));
  const known = new Set(owners.keys());
  const references = body.map((statement) => referencedNames(statement, known));
  const valueReferences = body.map((statement) => valueNames(statement, known));
  const read = new Set(body.flatMap((statement, index) => is.ImportDeclaration(statement) ? [] : [...valueReferences[index]!]));
  return { body, declarations, owners, imported, references, valueReferences, read };
}

/** What a tree keeps: statements by index, and the names it imports from the shared tree. */
interface Reached {
  readonly kept: Set<number>;
  readonly imports: Set<string>;
}

/**
 * The statements `roots` reach through the names they read. A statement in `held` is the shared
 * tree's: a name it declares is imported from there, and the statement isn't kept.
 */
function reach(module: IndexedModule, roots: readonly number[], held: ReadonlySet<number>): Reached {
  const reached: Reached = { kept: new Set(), imports: new Set() };
  const pending: number[] = [];
  const visit = (index: number) => {
    if (held.has(index)) {
      for (const name of module.declarations[index]!) reached.imports.add(name);
      return;
    }
    if (reached.kept.has(index)) return;
    reached.kept.add(index);
    pending.push(index);
  };
  roots.forEach(visit);
  settle(module, pending, visit);
  return reached;
}

function settle(module: IndexedModule, pending: number[], visit: (index: number) => void): void {
  while (pending.length > 0) {
    const index = pending.pop()!;
    for (const name of module.references[index]!) for (const owner of module.owners.get(name) ?? []) visit(owner);
  }
}

/**
 * Adds the statements that declare nothing and only do something, each where its declarations
 * are: once every name it reads, imports aside, is kept here or held by the shared tree, and it
 * reads at least one kept here. The shared tree takes none that read only imports: those stay in
 * each copy, as they were.
 */
function keepEffects(module: IndexedModule, reached: Reached, held: ReadonlySet<number>, isShared: boolean): void {
  const { body } = module;
  const pending: number[] = [];
  const visit = (index: number) => {
    if (held.has(index)) {
      for (const name of module.declarations[index]!) reached.imports.add(name);
    } else if (!reached.kept.has(index)) {
      reached.kept.add(index);
      pending.push(index);
    }
  };
  for (let changed = true; changed;) {
    changed = false;
    body.forEach((statement, index) => {
      if (reached.kept.has(index) || module.declarations[index]!.length > 0 || is.ImportDeclaration(statement) || isExport(statement)) return;
      const named = [...module.references[index]!].filter((name) => !module.imported.has(name));
      const owned = named.map((name) => module.owners.get(name) ?? []);
      if (!owned.every((owners) => owners.every((owner) => reached.kept.has(owner) || held.has(owner)))) return;
      const here = owned.some((owners) => owners.some((owner) => reached.kept.has(owner)));
      if (named.length > 0 ? !here : isShared) return;
      visit(index);
      settle(module, pending, visit);
      changed = true;
    });
  }
}

/** A function or class, which two copies would hold as two objects. */
function holdsIdentity(statement: Statement | Node): boolean {
  switch (statement.type) {
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      return true;
    case 'VariableDeclaration':
      return (statement as Extract<Node, { type: 'VariableDeclaration' }>).declarations.some((declarator) => {
        const init = declarator.init;
        return init != null && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression' || init.type === 'ClassExpression');
      });
    case 'ExportNamedDeclaration': {
      const declaration = (statement as Extract<Node, { type: 'ExportNamedDeclaration' }>).declaration;
      return declaration != null && holdsIdentity(declaration);
    }
    case 'ExportDefaultDeclaration':
      return holdsIdentity((statement as Extract<Node, { type: 'ExportDefaultDeclaration' }>).declaration);
    default:
      return false;
  }
}

/**
 * A page's copy: its imports, the shared tree's names after them, and its statements. A page
 * the shared tree holds is exported from there by its own name.
 *
 * A re-export from a module (`export { Board } from './Board'`) loads it, so it stays among the
 * imports, where it was: after them, `./Init` imported below it would run first (review
 * 2026-12-03).
 */
function pageBody(module: IndexedModule, page: Reached, exportName: string, sharedSpecifier: string, droppable: DroppableImports): Statement[] {
  const { body } = module;
  const result: Statement[] = [];
  const read = readNames(module, page.kept);
  const statements: Statement[] = [];
  body.forEach((statement, index) => {
    if (is.ImportDeclaration(statement)) {
      addImports(result, keptImport(statement, read, module.read, droppable));
      return;
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.declaration == null) {
      const specifiers = page.kept.has(index) ? statement.specifiers.filter((specifier) => exportedName(specifier.exported) === exportName) : [];
      if (specifiers.length > 0) {
        (statement.source == null ? statements : result).push({ ...statement, specifiers });
      } else {
        addImports(result, reexportedModule(statement, droppable));
      }
      return;
    }
    if (!page.kept.has(index)) return;
    statements.push(statement);
  });
  if (page.imports.size > 0) result.push(namedImport([...page.imports], sharedSpecifier));
  result.push(...statements);
  // The page itself is shared: `export function Board` became the shared tree's.
  if (!result.some((statement) => exportsName(statement, exportName))) result.push(namedExport([exportName]));
  return result;
}

/** The shared tree: its imports, its statements without their `export`, and what copies read. */
function sharedBody(module: IndexedModule, shared: Reached, needed: ReadonlySet<string>, droppable: DroppableImports): Statement[] {
  const { body } = module;
  const result: Statement[] = [];
  const read = readNames(module, shared.kept);
  body.forEach((statement, index) => {
    if (is.ImportDeclaration(statement)) {
      addImports(result, keptImport(statement, read, module.read, droppable));
      return;
    }
    if (!shared.kept.has(index)) return;
    if (statement.type === 'ExportNamedDeclaration') {
      if (statement.declaration != null) result.push(statement.declaration as Statement);
      return;
    }
    result.push(statement);
  });
  if (needed.size > 0) result.push(namedExport([...needed]));
  return result;
}

/** The names the kept statements read: all of them, and those read as values. */
interface ReadNames {
  readonly all: ReadonlySet<string>;
  readonly values: ReadonlySet<string>;
}

function readNames(module: IndexedModule, kept: ReadonlySet<number>): ReadNames {
  const all = new Set<string>();
  const values = new Set<string>();
  for (const index of kept) {
    if (is.ImportDeclaration(module.body[index]!)) continue;
    for (const name of module.references[index]!) all.add(name);
    for (const name of module.valueReferences[index]!) values.add(name);
  }
  return { all, values };
}

/** What a tree keeps of an import (`routeModuleTrees`): the import, what loads in its place, or nothing. */
function keptImport(
  statement: Extract<Node, { type: 'ImportDeclaration' }>,
  read: ReadNames,
  moduleRead: ReadonlySet<string>,
  droppable: DroppableImports,
): Statement[] {
  if (statement.specifiers.length === 0) return [statement];
  if (statement.importKind === 'type') return [];
  const isValue = (specifier: (typeof statement.specifiers)[number]) => !(is.ImportSpecifier(specifier) && specifier.importKind === 'type');
  const specifiers = statement.specifiers.filter((specifier) => read.all.has(specifier.local.name));
  if (specifiers.some((specifier) => isValue(specifier) && read.values.has(specifier.local.name))) return [{ ...statement, specifiers }];
  // Read by nothing here as a value, but by the module: it ran whatever the build's settings, and
  // a TypeScript build erases an import of types alone, so `import { Shape } from './Init'` would
  // no longer run `./Init`. What the module did as it loaded still happens first.
  const value = statement.specifiers.some((specifier) => isValue(specifier) && moduleRead.has(specifier.local.name));
  // `import defer` and `import source` ran nothing as the module loaded.
  if (value && statement.phase == null) return loadedInstead(String(statement.source.value), { ...statement, specifiers: [] }, droppable);
  if (value) return [];
  // Read as a value by nothing: the build erased it, or kept it under `verbatimModuleSyntax`. The
  // statement as it was leaves the build the same choice (review 2026-12-03, `buildDecides`).
  return [statement];
}

/**
 * What a copy that reads nothing from `source` imports in its place, so what the module did as it
 * loaded still happens before the page: `bare`, the module without names; when the module only
 * declares (`droppable`), what loading it did instead, the modules beneath it that do something
 * and its stylesheets, each with its attributes; nothing for the framework's that only declares.
 */
function loadedInstead(source: string, bare: Statement, droppable: DroppableImports): Statement[] {
  if (frameworkQuiet(source)) return [];
  const instead = droppable.get(source);
  return instead === undefined ? [bare] : instead.map(({ specifier, attributes }) => bareImport(specifier, attributes));
}

/**
 * A re-export a page's copy doesn't keep, as what loads in its place (`loadedInstead`):
 * `export { marker } from './Init'` ran `./Init` before the module, whatever a page used (review
 * 2026-12-03). Nothing for a local `export { a }` or a type.
 */
function reexportedModule(statement: Extract<Node, { type: 'ExportNamedDeclaration' }>, droppable: DroppableImports): Statement[] {
  if (statement.source == null || statement.exportKind === 'type') return [];
  const values = statement.specifiers.length === 0
    || statement.specifiers.some((specifier) => (specifier as { exportKind?: string }).exportKind !== 'type');
  if (!values) return [];
  const source = String(statement.source.value);
  const bare = b.ImportDeclaration({ specifiers: [], source: statement.source, attributes: statement.attributes ?? [], importKind: 'value', phase: null }) as Statement;
  return loadedInstead(source, bare, droppable);
}

/**
 * Adds `imports` to `result`, but not an import without names of a module an earlier import
 * without names loads already: a module runs once, where it is first imported. The compiler's own
 * import of a module (`_read_format`) and the author's, both unread by a page, would each go
 * bare. Only one without names surely runs: the build may erase an import with names
 * (`import { unused } from './Init'`), which then left `import './Init'` out (review 2026-12-03).
 */
function addImports(result: Statement[], imports: readonly Statement[]): void {
  const bare = (statement: Statement) => is.ImportDeclaration(statement) && statement.specifiers.length === 0 && statement.importKind !== 'type'
    ? String(statement.source.value)
    : null;
  for (const statement of imports) {
    const source = bare(statement);
    if (source !== null && result.some((earlier) => bare(earlier) === source)) continue;
    result.push(statement);
  }
}

export function bareImport(specifier: string, attributes: readonly ImportAttribute[] = []): Statement {
  // Copied: attributes may come from a source module's AST, which printing mutates in place.
  return b.ImportDeclaration({
    specifiers: [], source: stringLiteral(specifier),
    attributes: attributes.map((attribute) => copy(attribute) as ImportAttribute), importKind: 'value', phase: null,
  }) as Statement;
}

export function namedImport(names: readonly string[], specifier: string): Statement {
  return b.ImportDeclaration({
    specifiers: names.map((name) => b.ImportSpecifier({ imported: b.Identifier({ name }), local: b.Identifier({ name }), importKind: 'value' })),
    source: stringLiteral(specifier),
    attributes: [], importKind: 'value', phase: null,
  }) as Statement;
}

/** A page's module that loads the whole module and re-exports its page from it. */
export function reexportTree(tree: Program, exportName: string, moduleSpecifier: string): Program {
  return { ...tree, body: [namedExport([exportName], moduleSpecifier)] };
}

export function namedExport(names: readonly string[], from: string | null = null): Statement {
  return b.ExportNamedDeclaration({
    declaration: null, source: from === null ? null : stringLiteral(from), attributes: [], exportKind: 'value',
    specifiers: names.map((name) => b.ExportSpecifier({ local: b.Identifier({ name }), exported: b.Identifier({ name }), exportKind: 'value' })),
  }) as Statement;
}

function isExport(statement: Statement): boolean {
  return statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' || statement.type === 'ExportAllDeclaration';
}

/** Whether `statement` exports `name`: declares it under `export`, or lists it. */
function exportsName(statement: Statement, name: string): boolean {
  if (statement.type === 'ExportDefaultDeclaration') return name === 'default';
  if (statement.type !== 'ExportNamedDeclaration') return false;
  if (statement.declaration != null) return declaredNames(statement.declaration as Statement).includes(name);
  return statement.specifiers.some((specifier) => exportedName(specifier.exported) === name);
}

function exportedName(node: Node): string {
  return is.Identifier(node) ? node.name : String((node as { value?: unknown }).value);
}

/** The top-level names `statement` declares. */
export function declaredNames(statement: Statement | Node): string[] {
  switch (statement.type) {
    case 'ImportDeclaration':
      return (statement as Extract<Node, { type: 'ImportDeclaration' }>).specifiers.map((specifier) => specifier.local.name);
    case 'FunctionDeclaration':
    case 'ClassDeclaration': {
      const id = (statement as { id?: Node | null }).id;
      return id != null && is.Identifier(id) ? [id.name] : [];
    }
    case 'VariableDeclaration':
      return (statement as Extract<Node, { type: 'VariableDeclaration' }>).declarations.flatMap((declarator) => bindingNames(declarator.id));
    case 'ExportNamedDeclaration': {
      const declaration = (statement as Extract<Node, { type: 'ExportNamedDeclaration' }>).declaration;
      return declaration == null ? [] : declaredNames(declaration);
    }
    case 'ExportDefaultDeclaration':
      return declaredNames((statement as Extract<Node, { type: 'ExportDefaultDeclaration' }>).declaration);
    default:
      return [];
  }
}

/** The names a binding pattern declares; a default's expression declares none. */
function bindingNames(pattern: Node): string[] {
  if (is.Identifier(pattern)) return [pattern.name];
  const names: string[] = [];
  walk(pattern, {
    enter(node, context) {
      if (node.type === 'AssignmentPattern') {
        names.push(...bindingNames((node as { left: Node }).left));
        context.skip();
      } else if (is.Identifier(node)) {
        // An object pattern's key is not a binding unless it is shorthand, where key and value are the same node's name.
        const parent = context.parent;
        if (parent?.type === 'Property' && context.key === 'key' && (parent as { shorthand?: boolean }).shorthand !== true) return;
        names.push(node.name);
      }
    },
  });
  return names;
}

/**
 * The top-level names `statement` reads. An inner binding of the same name counts too: keeping
 * more than needed is safe, keeping less is not.
 */
export function referencedNames(statement: Statement, known: ReadonlySet<string>): Set<string> {
  const names = new Set<string>();
  walk(statement, {
    enter(node) {
      if (is.Identifier(node) && known.has(node.name)) names.add(node.name);
    },
  });
  return names;
}

/**
 * Where a type hangs off a value: an annotation, type arguments and parameters, `implements`,
 * and declarations of types alone. A name read beneath one is erased with it.
 */
export const TYPE_ROOTS: ReadonlySet<string> = new Set([
  'TSTypeAnnotation', 'TSTypeParameterInstantiation', 'TSTypeParameterDeclaration', 'TSClassImplements',
  'TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSDeclareFunction', 'TSIndexSignature',
]);

/** The names `referencedNames` finds outside types: `Shape` in `x as Shape` or `(): Shape` is not one. */
function valueNames(node: Node, known: ReadonlySet<string>, names = new Set<string>()): Set<string> {
  walk(node, {
    enter(child, context) {
      if (TYPE_ROOTS.has(child.type)) {
        context.skip();
      } else if (child.type === 'TSAsExpression' || child.type === 'TSSatisfiesExpression' || child.type === 'TSTypeAssertion') {
        // The value is the expression; the rest is its type, whatever kind of type node it is.
        valueNames((child as { expression: Node }).expression, known, names);
        context.skip();
      } else if (is.Identifier(child) && known.has(child.name)) {
        names.add(child.name);
      }
    },
  });
  return names;
}

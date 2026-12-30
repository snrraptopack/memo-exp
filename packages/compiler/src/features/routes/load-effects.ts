/**
 * What a module does as it loads (`wiki/compiler/routes.md`, "Route modules", "What loads first").
 * A page's copy of a route module (`route-modules.ts`) leaves out an import it reads nothing from,
 * so a page doesn't download another page's components. What loading that import did must still
 * happen, in the same order: the copy imports in its place each module beneath it that does
 * something as it loads and each stylesheet (`droppableImports`). It passes through
 * the modules that only declare, which loading changes nothing a program can see until it reads
 * a name of theirs.
 *
 * That holds because a module's imports run depth first, in the order it names them, before its
 * own top level: leaving out top levels that do nothing leaves what runs, and its order, as it was.
 *
 * Whether a module only declares errs towards "it does something", which only costs a bare
 * import. What a program can see a module do as it loads, and the rule each case meets:
 *
 * - a statement, or a call of any function: only declarations, and values computed by operators
 *   from literals and the module's own names (`quietTopLevel`, `quietValue`). No call counts, not
 *   even of a built-in: an application or a polyfill may replace `Intl.DateTimeFormat` while it
 *   runs, so what the compiler's own built-in does proves nothing about the browser's;
 * - a getter or an iterator: no member read, no spread, no destructuring, and no conversion of an
 *   object to a number or text, which runs its `valueOf` or `toString`;
 * - an error: no operator takes a BigInt (`1n + 1` throws), and no name is read before it holds a
 *   value: a `let`, `const` or class declared further down (`readyBefore`), or, on an import
 *   cycle, an import whose module may not have run yet (`loadEffects`);
 * - a class: `extends` names a class declared above, whose `prototype` is fixed (`localClass`),
 *   and no decorator runs;
 * - a resolved stylesheet, which changes the page: imported by its confirmed path from the copy,
 *   with its attributes. An unresolved stylesheet stays with its original importer.
 *   A package, which may do anything, and anything else the compiler didn't resolve to a module of
 *   the program, the bundler finds by the file naming it: a copy imports that module instead
 *   (`passes`);
 * - `using`, which disposes as the module finishes, and `import defer` or `import source`, which
 *   don't run their module now;
 * - the framework: an `@auwla/…` entry only declares when its package says so (`frameworkQuiet`);
 * - an import whose names nothing reads as a value, which the build erases or keeps by its
 *   settings: the module passes only when what it imports does nothing either way (`buildDecides`).
 *
 * A module that does something only through declarations reading nothing else of it
 * (`const date = new Intl.DateTimeFormat(…)` in a component) has a load twin (`twinNames`,
 * `load-twin.ts`): a module beside it holding those declarations, which the module imports back.
 * A copy imports the twin in its place, after what the module's own imports did, so the work
 * still runs once, in its order, and the page downloads none of the component.
 */
import { BindingFlags, walk, type Binding, type ImportAttribute, type Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Module, ResolvedModule } from '../../core/resolve';
import { directoryOf, joinPath, relativeModule } from '../../core/resolve/imports';
import type { CompileModulesOptions } from '../../options';

/**
 * A module's imports a copy reading nothing from may leave out, by specifier, each with what the
 * copy imports in its place, in the order they ran.
 */
export type DroppableImports = ReadonlyMap<string, readonly LoadedInstead[]>;

/** A module or stylesheet a copy imports, as a specifier from the copy, with its import's attributes. */
export interface LoadedInstead {
  readonly specifier: string;
  readonly attributes: readonly ImportAttribute[];
}

export interface LoadEffects {
  droppableImports(target: Module): DroppableImports;
  /** The load twins the copies import (`droppableImports`), by path. */
  twins(): ReadonlyMap<string, LoadTwin>;
}

/**
 * A module's load twin (`load-twin.ts`): the module it splits, the names it takes, and what it
 * imports first (`after`), as specifiers from the twin.
 *
 * `after` is what loading the module's imports did, without its stylesheets: the modules beneath
 * them that do something, and their twins. The module's top level ran once its imports had
 * finished; a twin importing none of them would sit beside them, and run while one waits on a
 * top-level `await` (review 2026-12-03: `setup started → formatter → setup finished`). Null when
 * the twin can't name one of them, and the twin loads the whole module.
 */
export interface LoadTwin {
  readonly source: string;
  readonly names: readonly string[];
  readonly after: readonly LoadedInstead[] | null;
}

/**
 * What the program's modules do as they load. A module is passed through (`passable`) when its
 * top level only declares (`quietTopLevel`), or it is a pure barrel
 * (`CompileModulesOptions.pureBarrels`), which a build skips by its contract.
 *
 * On an import cycle, the module a program imports first runs last, so another may read its names
 * before they hold values: `const pages = [Board]` then throws. The modules of a cycle are passed
 * through only together, when each only declares and none reads an import as it loads; otherwise
 * a copy imports the one it reached, which runs the cycle as it did. A module of a cycle has no
 * load twin either.
 *
 * `twinPath` names a module's load twin, from the module's path.
 */
export function loadEffects(
  modules: readonly ResolvedModule[],
  options: CompileModulesOptions,
  twinPath: (path: string) => string,
): LoadEffects {
  const paths = new Map(modules.map((entry) => [entry.module, entry.path]));
  const barrels = new Set(options.pureBarrels ?? []);
  const pure = new Set(modules.filter((entry) => barrels.has(entry.path)).map((entry) => entry.module));

  // The modules that only declare, and whether each reads an import as it loads.
  const readsImports = new Map<Module, boolean>();
  for (const { module } of modules) {
    const reads = { imports: false };
    if (pure.has(module)) readsImports.set(module, false);
    else if (quietTopLevel(module, reads)) readsImports.set(module, reads.imports);
  }
  const passable = new Set<Module>();
  // The names each module's load twin takes, of those that don't pass.
  const twinnable = new Map<Module, readonly string[]>();
  for (const group of loadingGroups([...paths.keys()], new Set(paths.keys()))) {
    const cycle = group.length > 1 || loadsItself(group[0]!);
    const passes = cycle ? group.every((module) => readsImports.get(module) === false) : readsImports.has(group[0]!);
    if (passes) {
      for (const module of group) passable.add(module);
    } else if (!cycle) {
      const names = twinNames(group[0]!);
      if (names !== null) twinnable.set(group[0]!, names);
    }
  }

  /**
   * Whether a copy may pass through `module` (`passes`): it only declares, and its imports can
   * move (`movable`), each a file the copy can name from elsewhere. That is a module the compiler
   * resolved or a stylesheet the project host confirmed. The bundler can resolve other imports by
   * the importing file's name. The copy preserves that lookup by importing the original module.
   *
   * An import whose names the module reads nothing of as a value is the build's to erase or keep
   * (`buildDecides`): its imports move only when loading what it imports does nothing either way
   * (`inert`). Otherwise the copy imports the module, and the build decides as it did.
   */
  const decidedBy = new Map<Module, ReadonlySet<Node>>();
  const decides = (module: Module, record: { readonly node: Node }): boolean => {
    let nodes = decidedBy.get(module);
    if (nodes === undefined) decidedBy.set(module, nodes = buildDecides(module));
    return nodes.has(record.node);
  };
  // The stylesheet a module's `<style>` block becomes, which the compiler prints itself: no host
  // can confirm it as a file (review 2026-12-03: every styled `.auwla` component stayed in every
  // page's copy).
  const ownStylesheets = new Map(modules.flatMap((entry) => entry.stylesheet === undefined ? [] : [[entry.module, entry.stylesheet.path] as const]));
  const stylesheet = (module: Module, specifier: string): string | undefined => {
    const path = paths.get(module)!;
    const own = ownStylesheets.get(module);
    if (own !== undefined && joinPath(directoryOf(path), specifier) === own) return own;
    return options.resolveStylesheet?.(specifier, path);
  };
  const moving = new Map<Module, boolean>();
  const movable = (module: Module): boolean => {
    const known = moving.get(module);
    if (known !== undefined) return known;
    // Asked again before it is known, on a cycle of such imports: the copy imports the module.
    moving.set(module, false);
    const result = staticRecords(module).every((record) => {
      const specifier = record.specifier!;
      if (decides(module, record)) return inert(record);
      if (record.resolvedFile == null) return frameworkQuiet(specifier) || stylesheet(module, specifier) !== undefined;
      return paths.has(record.resolvedFile as Module);
    });
    moving.set(module, result);
    return result;
  };
  const passes = (module: Module): boolean => passable.has(module) && movable(module);
  /** Whether a copy may import `module`'s load twin in its place, after what its imports did. */
  const hasTwin = (module: Module): boolean => twinnable.has(module) && movable(module);

  /** Whether loading what `record` imports does nothing a program can see. */
  const inert = (record: Module['imports'][number] | Module['exports'][number]): boolean => {
    if (frameworkQuiet(record.specifier!)) return true;
    const loaded = record.resolvedFile as Module | null;
    if (loaded == null || !paths.has(loaded) || !passes(loaded)) return false;
    const found: Effect[] = [];
    effects(loaded, new Set(), found);
    return found.length === 0;
  };

  /**
   * What loading `module`, which passes or has a load twin, does, in order: the modules beneath it
   * that do something, and its stylesheets, each with its import's attributes; then its twin, which
   * the module imports after everything else.
   */
  const effects = (module: Module, visited: Set<Module>, found: Effect[]): void => {
    if (visited.has(module) || pure.has(module)) return;
    visited.add(module);
    for (const record of staticRecords(module)) {
      const specifier = record.specifier!;
      // The framework's, or an import `passes` saw is inert whether the build keeps it or not.
      if (frameworkQuiet(specifier) || decides(module, record)) continue;
      const loaded = record.resolvedFile as Module | null;
      const attributes = attributesOf(module, record.node);
      if (loaded == null) found.push({ path: stylesheet(module, specifier)!, attributes, stylesheet: true });
      else if (passes(loaded) || hasTwin(loaded)) effects(loaded, visited, found);
      else found.push({ path: paths.get(loaded)!, attributes });
    }
    if (hasTwin(module)) found.push({ twin: module });
  };

  const twinPaths = new Map<Module, string>();
  const twinPathOf = (module: Module): string => {
    let path = twinPaths.get(module);
    if (path === undefined) twinPaths.set(module, path = twinPath(paths.get(module)!));
    return path;
  };
  const used = new Map<string, LoadTwin>();
  const specifierOf = (from: string, effect: Effect): string | null =>
    'twin' in effect ? specifierFrom(from, twinPathOf(effect.twin), true) : specifierFrom(from, effect.path);

  /** `module`'s twin, importing first what loading the module's imports did (`LoadTwin.after`). */
  const twinOf = (module: Module): LoadTwin => {
    const found: Effect[] = [];
    effects(module, new Set(), found);
    // Its own twin comes last.
    found.pop();
    const from = twinPathOf(module);
    const after: LoadedInstead[] = [];
    for (const effect of found) {
      // A stylesheet changes nothing the twin's declarations read, and doesn't wait.
      if ('path' in effect && effect.stylesheet === true) continue;
      const specifier = specifierOf(from, effect);
      if (specifier === null) return { source: paths.get(module)!, names: twinnable.get(module)!, after: null };
      if (!after.some((entry) => entry.specifier === specifier)) after.push({ specifier, attributes: 'twin' in effect ? [] : effect.attributes });
    }
    return { source: paths.get(module)!, names: twinnable.get(module)!, after };
  };

  return {
    droppableImports(target) {
      const droppable = new Map<string, readonly LoadedInstead[]>();
      const from = paths.get(target);
      if (from === undefined) return droppable;
      for (const record of [...target.imports, ...target.exports]) {
        const loaded = record.resolvedFile as Module | null | undefined;
        if (record.specifier == null || loaded == null || droppable.has(record.specifier)) continue;
        if (!passes(loaded) && !hasTwin(loaded)) continue;
        const found: Effect[] = [];
        effects(loaded, new Set(), found);
        const instead: LoadedInstead[] = [];
        let named = true;
        for (const effect of found) {
          // A twin exists only in the output, named with its extension as the shared copy is.
          const specifier = specifierOf(from, effect);
          if (specifier === null) named = false;
          else if (!instead.some((entry) => entry.specifier === specifier)) instead.push({ specifier, attributes: 'twin' in effect ? [] : effect.attributes });
        }
        if (!named) continue;
        droppable.set(record.specifier, instead);
        for (const effect of found) {
          if ('twin' in effect && !used.has(twinPathOf(effect.twin))) used.set(twinPathOf(effect.twin), twinOf(effect.twin));
        }
      }
      return droppable;
    },
    twins: () => used,
  };
}

/**
 * A module or stylesheet loading does, by its path from the program's root, with its import's
 * attributes; or a module's load twin, which is JavaScript the compiler prints, with none.
 */
type Effect =
  | { readonly path: string; readonly attributes: readonly ImportAttribute[]; readonly stylesheet?: true }
  | { readonly twin: Module };

/** The attributes (`with { type: 'json' }`) of the import or re-export statement holding `node`. */
function attributesOf(module: Module, node: Node): readonly ImportAttribute[] {
  return (statementOf(module, node) as { attributes?: readonly ImportAttribute[] | null } | undefined)?.attributes ?? [];
}

/** The top-level statement holding `node`. */
function statementOf(module: Module, node: Node): Node | undefined {
  return module.program.body.find((candidate) => candidate.start <= node.start && node.end <= candidate.end);
}

/**
 * The framework's packages whose entries only declare as a browser loads them, as they declare it
 * (`"sideEffects"` in `packages/*\/package.json`, which the bundler follows too), and the entries
 * of theirs that do something: `@auwla/runtime/hydrate` installs the hydration runtime (review
 * 2026-12-03), `@auwla/runtime/transitions.css` styles the page, and `@auwla/adapters/node-globals`
 * gives a Node server its own `Request` and `fetch`.
 * A package declaring nothing, such as `@auwla/compiler`, may do anything.
 * `load-effects.test.ts` checks both against the packages.
 */
const FRAMEWORK_QUIET_PACKAGES = new Set([
  '@auwla/adapters', '@auwla/data', '@auwla/devtools', '@auwla/events', '@auwla/language-service', '@auwla/router', '@auwla/runtime',
  '@auwla/server', '@auwla/universal', '@auwla/utils', '@auwla/vite',
]);
const FRAMEWORK_LOAD_EFFECTS = new Set([
  '@auwla/adapters/node-globals', '@auwla/runtime/hydrate', '@auwla/runtime/server', '@auwla/runtime/transitions.css',
]);

/** Whether `specifier` is the framework's and loading it does nothing a program can see. */
export function frameworkQuiet(specifier: string): boolean {
  const name = specifier.split('/', 2).join('/');
  return FRAMEWORK_QUIET_PACKAGES.has(name) && !FRAMEWORK_LOAD_EFFECTS.has(specifier);
}

/**
 * The nodes of `module`'s import records whose statement has names, none of which it reads as a
 * value: whether that statement runs is the build's to decide. TypeScript erases it, unless
 * `verbatimModuleSyntax` keeps it, and the compiler doesn't know which (review 2026-12-03: split,
 * the board ran an initializer the unsplit build erased, and dropped one it ran under
 * `verbatimModuleSyntax`). An import without names, or a value of which the module reads, runs
 * whatever the settings.
 */
function buildDecides(module: Module): ReadonlySet<Node> {
  const byStatement = new Map<Node, Module['imports'][number][]>();
  for (const record of module.imports) {
    if (record.typeOnly || record.kind === 'dynamic' || record.local == null) continue;
    const statement = statementOf(module, record.node);
    if (statement?.type !== 'ImportDeclaration') continue;
    const records = byStatement.get(statement);
    if (records === undefined) byStatement.set(statement, [record]);
    else records.push(record);
  }
  const nodes = new Set<Node>();
  for (const records of byStatement.values()) {
    if (records.some((record) => record.local!.references.some((reference) => !reference.inTypePosition))) continue;
    for (const record of records) nodes.add(record.node);
  }
  return nodes;
}

/**
 * `path`, from the program's root (`./src/a.css`, `../business/src/global.css`), as `from` imports
 * it (review 2026-12-03: `../business/…` was printed as written, one folder short). Null when
 * `from` lies outside the root and `path` inside it, which the root's own name, unknown here,
 * would have to spell.
 */
function specifierFrom(from: string, path: string, preserveExtension = false): string | null {
  const directory = directoryOf(from).replace(/^\.\//, '').split('/').filter((part) => part !== '' && part !== '.');
  const target = path.replace(/^\.\//, '').split('/');
  while (directory.length > 0 && directory[0] === target[0]) {
    directory.shift();
    target.shift();
  }
  if (directory.includes('..')) return null;
  return relativeModule(from, path, preserveExtension);
}

/**
 * Whether a module's top level only declares, so loading it changes nothing outside it: imports,
 * exports, functions, types, and variables and classes whose values are computed without effects
 * (`quietValue`). `const empty = { … }` is the module's own, which nothing sees until it reads a
 * name. A statement, or a value calling a function, may change something elsewhere. Notes in
 * `reads` whether a value reads an import.
 */
function quietTopLevel(module: Module, reads: { imports: boolean }): boolean {
  return module.program.body.every(quietStatement(module, reads));
}

/** Whether one of the module's top-level statements only declares (`quietTopLevel`). */
function quietStatement(module: Module, reads: { imports: boolean }): (statement: Node) => boolean {
  const quiet = (node: Node | null | undefined): boolean => node == null || quietValue(module, node, reads);
  const declares = (statement: Node): boolean => {
    switch (statement.type) {
      case 'ImportDeclaration':
        // `import defer` and `import source` don't run their module now: a bare import in its place would.
        return (statement as { phase?: string | null }).phase == null;
      case 'ExportAllDeclaration':
      case 'EmptyStatement':
      case 'FunctionDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSInterfaceDeclaration':
      case 'TSDeclareFunction':
        return true;
      case 'VariableDeclaration':
      {
        // `using` and `await using` dispose of their value when the module finishes loading
        // (review 2026-12-03). `const { flag } = config` reads `config.flag`, which may run a
        // getter, and `const [a] = list` runs its iterator: only a plain name can be quiet.
        const { kind, declarations } = statement as Extract<Node, { type: 'VariableDeclaration' }>;
        return (kind === 'const' || kind === 'let' || kind === 'var')
          && declarations.every((declarator) => declarator.id.type === 'Identifier' && quiet(declarator.init));
      }
      case 'ClassDeclaration':
        return quiet(statement);
      case 'ExportNamedDeclaration': {
        const declaration = (statement as Extract<Node, { type: 'ExportNamedDeclaration' }>).declaration;
        return declaration == null || declares(declaration);
      }
      case 'ExportDefaultDeclaration': {
        const declaration = (statement as Extract<Node, { type: 'ExportDefaultDeclaration' }>).declaration;
        return declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration'
          ? declares(declaration)
          : quiet(declaration);
      }
      default:
        return false;
    }
  };
  return declares;
}

/**
 * The names a module's load twin takes (`load-twin.ts`), or null when it can have none. The twin
 * holds the declarations that do something as the module loads (`const date = new
 * Intl.DateTimeFormat(…)`, a class with a decorator), with every declaration of the module they
 * read. The module imports them back after its other imports, so they still run after those and
 * before the rest of it, which only declares:
 *
 * - every other statement only declares (`quietStatement`), so running the twin's ahead of them
 *   changes nothing a program sees: none reads a twin's name before it holds a value
 *   (`readyBefore`), and none of the twin's reads one of theirs;
 * - the twin's declarations read no import, which the twin would load, and no `var`, which a
 *   statement above reads as `undefined`, where the twin would already have set it;
 * - nothing else assigns the twin's names: the module reads them back as imports, which no one
 *   can assign;
 * - none renders, reads `import.meta` or imports (both depend on the module's path), or waits at
 *   the top level; and the module names no global `eval`, whose code can read any name.
 */
function twinNames(module: Module): string[] | null {
  if (module.references.some((reference) => reference.binding == null && reference.name === 'eval')) return null;
  const quiet = quietStatement(module, { imports: false });
  const moved = new Set<Node>();
  const pending: Node[] = [];
  for (const statement of module.program.body) {
    if (quiet(statement)) continue;
    if (!twinDeclaration(statement)) return null;
    moved.add(statement);
    pending.push(statement);
  }
  while (pending.length > 0) {
    const read = twinReads(module, pending.pop()!);
    if (read === null) return null;
    for (const binding of read) {
      const declaring = statementOf(module, binding.declarations[0]!);
      if (declaring === undefined || !twinDeclaration(declaring)) return null;
      if (moved.has(declaring)) continue;
      moved.add(declaring);
      pending.push(declaring);
    }
  }

  const inside = (node: Node): boolean => [...moved].some((statement) => statement.start <= node.start && node.end <= statement.end);
  const names: string[] = [];
  for (const binding of module.rootScope.bindings) {
    const declaration = binding.declarations[0];
    if (declaration === undefined || !inside(declaration)) continue;
    if (binding.references.some((reference) => reference.isWrite && !inside(reference.node))) return null;
    names.push(binding.name);
  }
  return names;
}

/** A declaration a load twin can hold: `const`, `let`, a function or a class, exported or not. */
function twinDeclaration(statement: Node): boolean {
  switch (statement.type) {
    case 'VariableDeclaration': {
      const kind = (statement as Extract<Node, { type: 'VariableDeclaration' }>).kind;
      return kind === 'const' || kind === 'let';
    }
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      return (statement as { id?: Node | null }).id != null;
    case 'ExportNamedDeclaration': {
      const declaration = (statement as Extract<Node, { type: 'ExportNamedDeclaration' }>).declaration;
      return declaration != null && twinDeclaration(declaration);
    }
    default:
      return false;
  }
}

/**
 * The module's own top-level names `statement` reads as values, its imports included, which no
 * twin can hold (`twinDeclaration`); or null when a load twin can't hold the statement itself
 * (`twinNames`): it renders, reads `import.meta`, imports, or waits at the top level.
 */
function twinReads(module: Module, statement: Node): Set<Binding> | null {
  const read = new Set<Binding>();
  let holdable = true;
  const visit = (root: Node, inFunction: boolean): void => walk(root, {
    enter(node, context) {
      if (!holdable) return context.skip();
      switch (node.type) {
        case 'JSXElement':
        case 'JSXFragment':
        case 'MetaProperty':
        case 'ImportExpression':
          holdable = false;
          return;
        case 'AwaitExpression':
          if (!inFunction) holdable = false;
          return;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
          // `await` inside waits for the function, not for the module, a declaration's included.
          if (inFunction) return;
          visit(node, true);
          return context.skip();
      }
      if (!is.Identifier(node)) return;
      const reference = module.referenceOf(node);
      const binding = reference === null || reference.inTypePosition ? null : reference.binding;
      if (binding != null && binding.scope === module.rootScope) read.add(binding);
    },
  });
  visit(statement, false);
  return holdable ? read : null;
}

/**
 * Globals a value may name: the global object's own constants, which no program can change or
 * make a getter of. Any other global may be missing, an accessor, or a program's replacement.
 */
const CONSTANT_GLOBALS = new Set(['undefined', 'NaN', 'Infinity']);

/**
 * Whether evaluating `node` at the top level has no effect but its value, so no code of the
 * program, of a package or of the host runs and nothing throws: literals, the module's own names
 * once they hold their values (`readyBefore`), its imports, objects and arrays of such values,
 * functions (not run), operators that run no code, and `CONSTANT_GLOBALS`. A member read may run
 * a getter, a spread an iterator or getters, a call anything, and converting an object to a
 * number or text its `valueOf` or `toString`, so none counts, except converting literals. A class
 * counts when its static parts are such values.
 */
function quietValue(module: Module, node: Node, reads: { imports: boolean }): boolean {
  const quiet = (part: Node) => quietValue(module, part, reads);
  switch (node.type) {
    case 'Literal':
    case 'ThisExpression':
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return true;
    case 'Identifier':
      return quietName(module, node, reads);
    case 'TemplateLiteral':
      return primitiveValue(module, node);
    case 'ArrayExpression':
      return (node as { elements: readonly (Node | null)[] }).elements.every((element) => element === null || (element.type !== 'SpreadElement' && quiet(element)));
    case 'ObjectExpression':
      return (node as { properties: readonly Node[] }).properties.every((property) => {
        if (property.type === 'SpreadElement') return false;
        const { key, value, computed } = property as { key: Node; value: Node; computed: boolean };
        return (!computed || quietKey(module, key)) && quiet(value);
      });
    case 'UnaryExpression': {
      const { operator, argument } = node as { operator: string; argument: Node };
      if (operator === 'delete') return false;
      // `typeof`, `void` and `!` convert nothing; `-x`, `+x` and `~x` call an object's `valueOf`.
      return operator === 'typeof' || operator === 'void' || operator === '!' ? quiet(argument) : primitiveValue(module, argument);
    }
    case 'BinaryExpression': {
      const { operator, left, right } = node as { operator: string; left: Node; right: Node };
      if (operator === '===' || operator === '!==') return quiet(left) && quiet(right);
      return primitiveValue(module, node);
    }
    case 'LogicalExpression':
      return quiet((node as { left: Node }).left) && quiet((node as { right: Node }).right);
    case 'ConditionalExpression': {
      const { test, consequent, alternate } = node as { test: Node; consequent: Node; alternate: Node };
      return quiet(test) && quiet(consequent) && quiet(alternate);
    }
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
      return quiet((node as { expression: Node }).expression);
    case 'ClassDeclaration':
    case 'ClassExpression': {
      const { superClass, body } = node as { superClass: Node | null; body: { body: readonly Node[] } };
      if (decorated(node) || (superClass != null && !localClass(module, superClass))) return false;
      return body.body.every((member) => {
        if (member.type === 'StaticBlock' || decorated(member)) return false;
        const { static: isStatic, computed, key, value } = member as { static?: boolean; computed?: boolean; key?: Node; value?: Node | null };
        if (computed === true && !(key != null && quietKey(module, key))) return false;
        return isStatic !== true || member.type === 'MethodDefinition' || value == null || quiet(value);
      });
    }
    default:
      return false;
  }
}

/**
 * Whether a computed key (`{ ['a']: 1 }`, `class { [1]() {} }`) runs no code: the key is converted
 * to a property key, which runs an object's `Symbol.toPrimitive` or `toString`. A regular
 * expression is an object (review 2026-12-03: `{ [/hello/]: 'yes' }` ran a program's conversion).
 */
function quietKey(module: Module, key: Node): boolean {
  return primitiveValue(module, key);
}

/**
 * Whether `extends` names a class the module declared above: `class Tool extends Base {}` reads
 * `Base.prototype`, which runs a getter when `Base` is a proxy or an object of a package (review
 * 2026-12-03). A class's own `prototype` is a fixed value.
 */
function localClass(module: Module, node: Node): boolean {
  const binding = is.Identifier(node) ? module.referenceOf(node)?.binding : null;
  return binding != null && binding.has(BindingFlags.Class) && !binding.has(BindingFlags.ValueImport) && readyBefore(module, binding, node);
}

/** Whether a class or member has decorators, which run as the class is defined. */
function decorated(node: Node): boolean {
  return ((node as { decorators?: readonly Node[] | null }).decorators?.length ?? 0) > 0;
}

/** Whether reading the name `node` runs nothing and can't throw. */
function quietName(module: Module, node: Node, reads: { imports: boolean }): boolean {
  const binding = module.referenceOf(node)?.binding;
  if (binding == null) return CONSTANT_GLOBALS.has((node as { name: string }).name);
  if (binding.has(BindingFlags.ValueImport)) {
    reads.imports = true;
    return true;
  }
  return readyBefore(module, binding, node);
}

/**
 * Whether a binding holds its value when the top level reads it at `node`: a function or a `var`
 * always does (a `var` read early is `undefined`, which throws nothing); a `let`, `const` or class
 * once its whole statement has run. `const a = b; const b = 1;` throws a `ReferenceError`.
 */
function readyBefore(module: Module, binding: Binding, node: Node): boolean {
  if (!binding.has(BindingFlags.BlockScopedVariable | BindingFlags.Class)) return true;
  const declaration = binding.declarations[0];
  if (declaration === undefined) return false;
  const statement = module.program.body.find((candidate) => candidate.start <= declaration.start && declaration.end <= candidate.end);
  return statement !== undefined && statement.end <= node.start;
}

/**
 * A value built from literals and `CONSTANT_GLOBALS`, so converting or comparing it runs no code.
 * No BigInt: an operator on one can throw (`1n + 1`, `+1n`, `1n / 0n`). No regular expression: it
 * is an object, which converting runs `RegExp.prototype`'s `Symbol.toPrimitive` or `toString`, a
 * program's to replace (`` `${/x/}` ``, `/x/ + ''`; review 2026-12-03).
 */
function primitiveValue(module: Module, node: Node): boolean {
  const primitive = (part: Node) => primitiveValue(module, part);
  switch (node.type) {
    case 'Literal':
      return (node as { bigint?: string | null }).bigint == null && (node as { regex?: unknown }).regex == null;
    case 'Identifier':
      return CONSTANT_GLOBALS.has((node as { name: string }).name) && module.referenceOf(node)?.binding == null;
    case 'TemplateLiteral':
      return (node as { expressions: readonly Node[] }).expressions.every(primitive);
    case 'UnaryExpression':
      return (node as { operator: string }).operator !== 'delete' && primitive((node as { argument: Node }).argument);
    case 'BinaryExpression': {
      const { operator, left, right } = node as { operator: string; left: Node; right: Node };
      return operator !== 'in' && operator !== 'instanceof' && primitive(left) && primitive(right);
    }
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return primitive((node as { expression: Node }).expression);
    default:
      return false;
  }
}

/** A module's static imports and re-exports that load a module, in source order. */
function staticRecords(module: Module) {
  return [
    ...module.imports.filter((record) => record.kind !== 'dynamic' && record.kind !== 'augmentation' && !record.typeOnly),
    ...module.exports.filter((record) => record.specifier != null && !record.typeOnly),
  ].sort((a, b) => a.node.start - b.node.start);
}

/**
 * The modules of the program that load one another in a cycle, or a module on its own: its
 * strongly connected groups, by static imports and re-exports (Tarjan's algorithm).
 */
function loadingGroups(modules: readonly Module[], known: ReadonlySet<Module>): Module[][] {
  const groups: Module[][] = [];
  const order = new Map<Module, number>();
  const lowest = new Map<Module, number>();
  const stack: Module[] = [];
  const onStack = new Set<Module>();
  const visit = (module: Module): void => {
    order.set(module, order.size);
    lowest.set(module, order.get(module)!);
    stack.push(module);
    onStack.add(module);
    for (const record of staticRecords(module)) {
      const loaded = record.resolvedFile as Module | null;
      if (loaded == null || !known.has(loaded)) continue;
      if (!order.has(loaded)) {
        visit(loaded);
        lowest.set(module, Math.min(lowest.get(module)!, lowest.get(loaded)!));
      } else if (onStack.has(loaded)) {
        lowest.set(module, Math.min(lowest.get(module)!, order.get(loaded)!));
      }
    }
    if (lowest.get(module) !== order.get(module)) return;
    const group: Module[] = [];
    for (let member: Module | undefined; member !== module;) {
      member = stack.pop()!;
      onStack.delete(member);
      group.push(member);
    }
    groups.push(group);
  };
  for (const module of modules) if (!order.has(module)) visit(module);
  return groups;
}

function loadsItself(module: Module): boolean {
  return staticRecords(module).some((record) => record.resolvedFile === module);
}

/**
 * Where a program may run foreign code without a call the compiler can see.
 *
 * Foreign code is any the compiler does not compile: an installed package (`../decisions.md`,
 * 2026-11-05), code run from text (`new Function(…)`, `eval`), or a global that a browser or an
 * engine does not define (`host-globals.ts`), which a third-party script put there. A value it
 * made can run it again with no call: a getter, a setter, `valueOf` or `toString`, an iterator.
 * That code may change state in its closures, or program data it was handed earlier.
 *
 * The runtime finds what foreign code changed (`runtime/src/mutation.ts`, `checkTouchable`): it
 * keeps every object that crosses between the program and foreign code, with what each reaches,
 * and compares them at each boundary of the app's own code. No authored expression is rewritten
 * for this, so no site has to be found: a getter run anywhere is seen at the next boundary. The
 * compiler tells the runtime where data crosses, conservatively:
 * - a call whose callee may be foreign code hands it what the call names, and its result comes
 *   back (`handsToForeign`; `mutations.ts` passes `2`). Known names decide (`wiki/rules.md`,
 *   rule 3): a known method of a value foreign code did not make, a host's or the framework's
 *   function and the program's own functions are not foreign code;
 * - a function foreign code may call takes what that code passes and hands back what it returns
 *   (`mayBeCalledByForeign`, `callbacks.ts`), and one that begins a stretch of its own in which
 *   foreign code may run ends with a boundary (`runsInItsCaller`, `mayRunForeignCode`);
 * - a module's package imports and unhosted globals it reads are watched (`watchedSources`).
 * None of this applies to a program with no foreign code anywhere (`inForeignProgram`).
 *
 * A name holding a foreign value is also read by the calls that name it, as a hidden read
 * (`foreignNamesIn`, `mutations.ts`): its state may sit in a closure no snapshot sees. A call of a
 * compiled function that is given such a value tells the runtime of it (`compiled-calls.ts`), and
 * is not lowered to a read (`optimize/helpers.ts`).
 *
 * "Conservatively": a value counts as foreign when its expression names foreign code anywhere,
 * not only at its root (`{ items: [make(counter)] }`), and so does a name given one by any
 * assignment, store, loop, catch or callback parameter foreign code calls.
 */
import type { Binding, Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, isNamespaceImport, type Module, outerParent, unresolvedReferences } from '../../core/syntax';
import { importedDefinition } from '../../core/resolve';
import { forwardedSpecifiers, importOf, isDataFile, namespaceExport,namespaceModule, outsideSpecifiers, valueExport } from '../../core/resolve/exports';
import { isRouteModuleLoad } from '../../core/resolve/route-loads';
import { variableDeclaration } from '../../core/graph/inputs';
import { methodFact } from '../../optimize/method-facts';
import { isHostGlobal } from './host-globals';
import { resolveConstructedClass } from './store-methods';

export { outerParent };

const verdicts = new WeakMap<Binding, boolean>();
const programRuntimePaths = new WeakMap<Module, string>();

/** Host globals that run code from text: what they make is foreign code. */
const CODE_FROM_TEXT = new Set(['Function', 'eval']);
/** Names for the global object itself: `window.makeBox` is the global `makeBox`. */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);
/** The language's objects that only hold functions and constants of its own, and nothing of a page's. */
const LANGUAGE_NAMESPACES = new Set([
  'Math', 'JSON', 'Reflect', 'Atomics', 'Intl', 'Object', 'Array', 'Number', 'String', 'BigInt', 'Symbol', 'Date', 'Promise',
]);

/**
 * Whether `binding` may hold a value foreign code made, or data one was stored into:
 *
 * - a name imported from an uncompiled package (`import { store } from 'lib'`); a framework
 *   package is compiled code's partner, not one of these;
 * - a name given a foreign value anywhere: its initializer, an assignment, a `for … of` over
 *   one, a `catch` around foreign code, a parameter of a callback foreign code calls
 *   (`lib.on('change', (item) => …)`);
 * - a name whose data a foreign value is stored into (`state.box = make(state)`,
 *   `state.items.push(lib.item())`).
 */
export function holdsForeignValue(binding: Binding): boolean {
  const known = verdicts.get(binding);
  if (known !== undefined) return known;
  // A cycle (`let a = b; let b = a`) holds nothing foreign.
  verdicts.set(binding, false);
  const verdict = decide(binding);
  verdicts.set(binding, verdict);
  return verdict;
}

function decide(binding: Binding): boolean {
  const imported = importOf(binding);
  if (imported !== undefined) {
    if (imported.typeOnly) return false;
    if (imported.resolvedFile === null) return foreignSpecifier(binding.file, imported.specifier);
    if (imported.name === null) return isNamespaceImport(imported) && exportsForeign(imported.resolvedFile);
    return exportHoldsForeign(imported.resolvedFile, imported.name);
  }
  const module = binding.file;
  return valuesOf(binding).some((value) => mayBeForeign(module, value))
    || storesInto(binding).some((value) => mayBeForeign(module, value))
    || givenByForeignCode(binding);
}

function isFrameworkSpecifier(module: Module, specifier: string): boolean {
  if (specifier.startsWith('@auwla/')) return true;
  const runtimePath = programRuntimePaths.get(module);
  return runtimePath !== undefined && (specifier === runtimePath || specifier.startsWith(`${runtimePath}/`));
}

/**
 * Whether an import outside the compiled modules is foreign code: anything but the framework's own
 * (`@auwla/…` or the configured `runtimePath`). A relative one too: a file the compiler was not
 * given (`./outside.js`) runs uncompiled, and one not yet written turns into compiled code when it
 * is, which recompiles its importer (`project/project.test.ts`).
 *
 * Not a JSON file (`isDataFile`): nothing in it can change the page by itself, so nothing of it
 * needs comparing. Until 2027-01-01 it counted: the homepage's film, drawn from a JSON file of some
 * thousand objects, got 8 frames a second.
 */
function foreignSpecifier(module: Module, specifier: string): boolean {
  return !isFrameworkSpecifier(module, specifier) && !isDataFile(specifier);
}

/** Whether any of the packages a module passes on is foreign code. */
function anyForeign(module: Module, specifiers: readonly string[]): boolean {
  return specifiers.some((specifier) => foreignSpecifier(module, specifier));
}

/**
 * Whether what a module of the program exports as `name` may be a foreign value: one its module
 * holds, a package's passed on (`export { sdk } from 'lib'`), or an unnamed default made of one.
 */
function exportHoldsForeign(module: Module, name: string): boolean {
  if (forwardsForeign(module, name)) return true;
  const exported = valueExport(module, name);
  if (exported === null) return false;
  if (exported.kind === 'binding') return holdsForeignValue(exported.binding);
  if (exported.kind === 'namespace') return exportsForeign(exported.module);
  const declared = exported.exported.node;
  return is.ExportDefaultDeclaration(declared) && mayBeForeign(exported.exported.file, declared.declaration);
}

/** `kit.sdk` where `kit` is a namespace import of a module of the program: that module's export. */
function namespaceMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): { module: Module; name: string } | null {
  const object = unwrapExpression(member.object);
  const binding = is.Identifier(object) ? module.referenceOf(object)?.binding ?? null : null;
  const namespace = binding === null ? null : namespaceModule(binding);
  const name = memberName(member);
  return namespace === null || name === null ? null : { module: namespace, name };
}

/** Whether a module of the program forwards `name` from a package, through any number of barrels. */
function forwardsForeign(module: Module, name: string): boolean {
  return anyForeign(module, outsideSpecifiers(module, name));
}

/** Whether a module's namespace (`import * as kit`, `await import('./kit')`) gives any foreign value. */
function exportsForeign(module: Module): boolean {
  const known = namespaceVerdicts.get(module);
  if (known !== undefined) return known;
  // A module exporting its own namespace holds what the rest of it does.
  namespaceVerdicts.set(module, false);
  const verdict = anyForeign(module, forwardedSpecifiers(module))
    || module.exportedNames().some((name) => exportHoldsForeign(module, name));
  namespaceVerdicts.set(module, verdict);
  return verdict;
}

const namespaceVerdicts = new WeakMap<Module, boolean>();

/**
 * The module an `import()` loads: one of the program's, or `'foreign'` or `'framework'` as for a
 * static import. One whose name is worked out as it runs (`import(url)`) may be any, so foreign.
 */
function loadedModule(module: Module, load: Extract<Node, { type: 'ImportExpression' }>): Module | 'foreign' | 'framework' {
  if (!is.Literal(load.source) || typeof load.source.value !== 'string') return 'foreign';
  const specifier = load.source.value;
  const entry = module.imports.find((imported) => imported.kind === 'dynamic' && imported.specifier === specifier);
  if (entry !== undefined && entry.resolvedFile !== null) return entry.resolvedFile;
  return foreignSpecifier(module, specifier) ? 'foreign' : 'framework';
}

/**
 * Whether what an `import()` loads may give a foreign value. Not one the compiler wrote for a
 * route's lazy page: the page is the program's, and goes straight to the router.
 */
function loadsForeign(module: Module, load: Extract<Node, { type: 'ImportExpression' }>): boolean {
  if (isRouteModuleLoad(module, load)) return false;
  const loaded = loadedModule(module, load);
  return loaded === 'foreign' || (loaded !== 'framework' && exportsForeign(loaded));
}

/**
 * Whether the program takes what an `import()` gives. One it drops (`await import('./theme.css');`)
 * brings no value in, as `import './theme.css'` does not.
 */
function takesLoaded(module: Module, load: Node): boolean {
  let parent = outerParent(module, load);
  while (is.AwaitExpression(parent) || (is.UnaryExpression(parent) && parent.operator === 'void')) parent = outerParent(module, parent);
  return !is.ExpressionStatement(parent);
}

/** A name imported from the framework (`@auwla/…` or `runtimePath`): its functions are the framework's own code. */
function frameworkImport(binding: Binding): boolean {
  const imported = importOf(binding);
  return imported !== undefined && imported.resolvedFile === null && isFrameworkSpecifier(binding.file, imported.specifier);
}

/**
 * A name only ever holding what a framework function returned (`const release =
 * protectLiveSources(sources)`): the framework's own code, as its import is.
 */
function frameworkMade(binding: Binding): boolean {
  const values = valuesOf(binding);
  return values.length > 0 && values.every((value) => {
    const call = unwrapExpression(value);
    if (!is.CallExpression(call)) return false;
    const callee = unwrapExpression(call.callee);
    const named = is.Identifier(callee) ? binding.file.referenceOf(callee)?.binding : undefined;
    return named !== undefined && named !== null && frameworkImport(named);
  });
}

/**
 * Whether evaluating `expression` may give a value foreign code made. Any part may: an element of
 * an array literal, a property of an object literal, a branch of `?:`, the result of a call of a
 * foreign function, of a program function using foreign code, or of any call given a foreign
 * value (`Array.from(steps)`, `wrap(box)`).
 */
export function mayBeForeign(module: Module, expression: Node): boolean {
  if (is.Identifier(expression)) return foreignName(module, expression);
  if (is.ImportExpression(expression)) return loadsForeign(module, expression);
  if (is.MemberExpression(expression)) {
    const exported = namespaceMember(module, expression);
    if (exported !== null) return exportHoldsForeign(exported.module, exported.name);
    if (mayBeForeign(module, expression.object) || foreignGlobalMember(module, expression)) return true;
    // `document.sdk`: what the program put there, or unknown (`hostMember`).
    const path = hostSteps(module, expression);
    if (path === null || path.length < 2) return false;
    const held = hostMember(module, path);
    if (held === 'host') return false;
    return held === 'unknown' || held.some((write) => mayBeForeign(write.module, write.value));
  }
  if (is.CallExpression(expression) || is.NewExpression(expression)) {
    if (expression.arguments.some((argument) => mayBeForeign(module, argument))) return true;
    const callee = expression.callee;
    if (is.Identifier(callee)) {
      const named = programFunctionOf(module, callee);
      if (named !== null) return usesForeignCode(named.module, named.fn);
    }
    return mayBeForeign(module, callee);
  }
  if (is.ObjectExpression(expression)) {
    return expression.properties.some((property) => is.SpreadElement(property)
      ? mayBeForeign(module, property.argument)
      : !is.Function(property.value) && mayBeForeign(module, property.value as Node));
  }
  if (is.ArrayExpression(expression)) {
    return expression.elements.some((element) => element !== null && mayBeForeign(module, element));
  }
  if (is.SpreadElement(expression) || is.AwaitExpression(expression)) return mayBeForeign(module, expression.argument);
  if (is.ConditionalExpression(expression)) {
    return mayBeForeign(module, expression.consequent) || mayBeForeign(module, expression.alternate);
  }
  if (is.LogicalExpression(expression)) return mayBeForeign(module, expression.left) || mayBeForeign(module, expression.right);
  if (is.SequenceExpression(expression)) return mayBeForeign(module, expression.expressions.at(-1)!);
  if (is.AssignmentExpression(expression)) return mayBeForeign(module, expression.right);
  if (is.TaggedTemplateExpression(expression)) {
    return mayBeForeign(module, expression.tag) || expression.quasi.expressions.some((part) => mayBeForeign(module, part));
  }
  if (is.ParenthesizedExpression(expression) || is.TSNonNullExpression(expression) || is.TSAsExpression(expression)
    || is.TSSatisfiesExpression(expression) || is.ChainExpression(expression)) {
    return mayBeForeign(module, expression.expression);
  }
  // Literals, templates, operators, functions and classes give primitives or the program's own values.
  return false;
}

/**
 * Whether `expression` gives only what foreign code made or holds: a package's import, a global no
 * host defines, a member or a call's result of one, or a name that only ever holds one or nothing
 * (`let sdk = null; … sdk = window.analytics`). `mayBeForeign` also says yes to the program's own
 * object where it may be either (`ready ? box : sdk`) or holds something foreign
 * (`{ run: sdk.run }`). Such a receiver must still be registered when foreign code is called on
 * it, and one this function accepts was registered where it came in.
 */
export function certainlyForeign(module: Module, expression: Node): boolean {
  return onlyForeign(module, expression, new Set());
}

/** The variable that `paints.red` reads, where `paints` is a whole file of the program (`import * as paints from './paints'`). */
export function memberDefinition(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): Binding | null {
  const exported = namespaceMember(module, member);
  return exported === null ? null : namespaceExport(exported.module, exported.name);
}

/** `certainlyForeign`, with the names being decided: one given itself (`sdk = sdk`) adds no value. */
function onlyForeign(module: Module, expression: Node, deciding: Set<Binding>): boolean {
  const value = unwrapExpression(expression);
  if (is.Identifier(value)) {
    const reference = module.referenceOf(value);
    if (reference === undefined || reference === null || reference.inTypePosition) return false;
    const binding = reference.binding;
    if (binding === null) return foreignGlobal(module, value.name) && globalWrites(module, value.name) === null;
    return holdsOnlyForeign(binding, deciding);
  }
  if (is.AwaitExpression(value)) return onlyForeign(module, value.argument, deciding);
  // Not one whose name is worked out as it runs: that may be the program's own module.
  if (is.ImportExpression(value)) return is.Literal(value.source) && loadedModule(module, value) === 'foreign';
  if (is.MemberExpression(value)) {
    if (onlyForeign(module, value.object, deciding)) return true;
    // `paints.red`, of another file of the program: what that file gives the name.
    const exported = memberDefinition(module, value);
    if (exported !== null) return holdsOnlyForeign(exported, deciding);
    // `window.analytics`: a global, unless the module writes it.
    return foreignGlobalMember(module, value) && !value.computed && is.Identifier(value.property)
      && globalWrites(module, value.property.name) === null;
  }
  if (is.CallExpression(value) || is.NewExpression(value)) return onlyForeign(module, value.callee, deciding);
  return false;
}

/**
 * Whether every value a name is given is foreign code's, or a placeholder until it is. A name
 * imported from the program's own module is decided where it is defined.
 */
function holdsOnlyForeign(binding: Binding, deciding: Set<Binding>): boolean {
  const imported = importOf(binding);
  if (imported !== undefined) {
    if (imported.resolvedFile === null) return holdsForeignValue(binding);
    const definition = importedDefinition(binding);
    if (definition !== null) return holdsOnlyForeign(definition, deciding);
    const outside = imported.name === null ? [] : outsideSpecifiers(imported.resolvedFile, imported.name);
    return outside.length > 0 && outside.every((specifier) => foreignSpecifier(binding.file, specifier));
  }
  if (deciding.has(binding)) return true;
  const module = binding.file;
  const declarator = variableDeclaration(binding);
  // Not a parameter, a `catch` binding, a destructured name or a loop's: what those hold is not
  // written where they are declared.
  if (declarator === null || declarator.id !== binding.declarations[0] || binding.declarations.length !== 1) return false;
  const declaration = module.parentOf(declarator);
  const loop = declaration === null ? null : module.parentOf(declaration);
  if (is.ForOfStatement(loop) || is.ForInStatement(loop)) return false;

  const values: Node[] = declarator.init === null ? [] : [declarator.init];
  for (const reference of binding.references) {
    if (!reference.isWrite || reference.inTypePosition) continue;
    const write = module.parentOf(reference.node);
    if (!is.AssignmentExpression(write) || write.left !== reference.node) return false;
    values.push(write.right);
  }
  deciding.add(binding);
  const given = values.filter((value) => !givesNothing(module, value));
  const verdict = given.length > 0 && given.every((value) => onlyForeign(module, value, deciding));
  deciding.delete(binding);
  return verdict;
}

/** A placeholder with no data to register: `null`, `undefined`, `void 0`, or another primitive (`false`). */
function givesNothing(module: Module, expression: Node): boolean {
  const value = unwrapExpression(expression);
  // A regular expression is a literal too, and an object.
  if (is.Literal(value)) return value.raw === 'null' || (value.value !== null && typeof value.value !== 'object');
  if (is.UnaryExpression(value)) return value.operator === 'void' && is.Literal(unwrapExpression(value.argument));
  return is.Identifier(value) && value.name === 'undefined' && module.referenceOf(value)?.binding === null;
}

/**
 * Whether code may run foreign code where no call of it shows: it names a value foreign code
 * made, a global other code defined, code run from text, or a program function that does,
 * transitively. Such code cannot report every edit itself, so its caller observes it.
 */
export function usesForeignCode(module: Module, code: Node): boolean {
  const cached = usesVerdicts.get(code);
  if (cached !== undefined) return cached;
  // A function calling itself uses what the rest of it uses.
  usesVerdicts.set(code, false);
  let found = false;
  visitForeign(module, code, true, () => {
    found = true;
    return false;
  });
  usesVerdicts.set(code, found);
  return found;
}

const usesVerdicts = new WeakMap<Node, boolean>();

/**
 * The program names in `code` itself that may hold a foreign value (`box` in
 * `items.map((item) => item + box.value)`). They are where the code stands, so an observation
 * placed there reads the same bindings (`mutations.ts`).
 */
export function foreignNamesIn(module: Module, code: Node): Binding[] {
  const names: Binding[] = [];
  visitForeign(module, code, false, (binding) => {
    // A name declared inside the code (a callback's parameter) does not exist where it stands.
    const declared = binding?.declarations[0];
    const inside = declared !== undefined && code.start <= declared.start && declared.end <= code.end;
    if (binding !== null && !inside && !names.includes(binding)) names.push(binding);
    return true;
  });
  return names;
}

/**
 * Where foreign code enters a module: its package imports (values, not types), also through the
 * program's own barrels, the globals no host defines that it reads, whether it runs code from
 * text, and whether it takes a package in with no import to name it: `import('lib')`,
 * `export { sdk } from 'lib'`. The runtime watches the first two (`watchForeign`): what they hold,
 * and what they hold later, is foreign code's. What an `import()` gives crosses where it is taken.
 */
export function foreignSources(module: Module): { imports: Binding[]; globals: string[]; codeFromText: boolean; unnamed: boolean } {
  const imports: Binding[] = [];
  for (const entry of module.imports) {
    // The same test `holdsForeignValue` makes of an imported binding.
    const local = entry.local;
    if (entry.typeOnly || local === null) continue;
    const foreign = entry.resolvedFile === null ? foreignSpecifier(module, entry.specifier)
      : entry.name !== null && forwardsForeign(entry.resolvedFile, entry.name);
    if (foreign && !imports.includes(local) && holdsForeignValue(local)) imports.push(local);
  }
  const unnamed = anyForeign(module, forwardedSpecifiers(module))
    || findAll(module.program, 'ImportExpression').some((load) => loadsForeign(module, load) && takesLoaded(module, load));
  const globals: string[] = [];
  let codeFromText = false;
  for (const reference of unresolvedReferences(module)) {
    if (reference.inTypePosition || reference.isWrite) continue;
    if (CODE_FROM_TEXT.has(reference.name)) {
      codeFromText = true;
      continue;
    }
    if (!globals.includes(reference.name) && foreignGlobal(module, reference.name)) globals.push(reference.name);
  }
  walk(module.program, {
    enter: (node) => {
      if (!is.MemberExpression(node) || !foreignGlobalMember(module, node)) return;
      if (!node.computed && is.Identifier(node.property)) {
        if (CODE_FROM_TEXT.has(node.property.name)) codeFromText = true;
        else if (!globals.includes(node.property.name)) globals.push(node.property.name);
      }
    },
  });
  return { imports, globals, codeFromText, unnamed };
}

/**
 * The sources the runtime watches (`watchForeign`): those the module uses as more than a callee.
 * A package function only called keeps nothing the program reads through it: what a call gives
 * back or is handed crosses at the call (`handsToForeign`). An unused import is not read at all,
 * so a page that reads nothing of a package keeps no name of it.
 */
export function watchedSources(module: Module): { imports: Binding[]; globals: WatchedGlobal[] } {
  const sources = foreignSources(module);
  const read = (reference: { node: Node; inTypePosition: boolean; isWrite: boolean }) => {
    if (reference.inTypePosition || reference.isWrite) return false;
    const parent = outerParent(module, reference.node);
    return !((is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === reference.node);
  };
  const globalReads = new Set<string>();
  const bare = new Set<string>();
  for (const reference of unresolvedReferences(module)) {
    if (!read(reference)) continue;
    globalReads.add(reference.name);
    bare.add(reference.name);
  }
  walk(module.program, {
    enter: (node) => {
      // `window.sdk.state`: read through the global object.
      if (is.MemberExpression(node) && foreignGlobalMember(module, node) && !node.computed && is.Identifier(node.property)) {
        const parent = outerParent(module, node);
        if (!((is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === node)) {
          globalReads.add(node.property.name);
        }
      }
    },
  });
  return {
    imports: sources.imports.filter((binding) => binding.references.some(read)),
    globals: sources.globals.filter((name) => globalReads.has(name)).map((name) => ({ name, bare: bare.has(name) })),
  };
}

/**
 * A global the runtime watches (`watchedSources`). `bare`: the module reads it by its own name,
 * which no binding of the module shadows (the reference resolves to no binding), so a script's
 * top-level `let` may hold it; otherwise only through the global object (`globalThis.Provider`),
 * whose name a binding of the module may also use.
 */
export interface WatchedGlobal {
  readonly name: string;
  readonly bare: boolean;
}

const foreignPrograms = new WeakMap<Module, boolean>();

/**
 * Note, for each module of one program, whether any of them lets foreign code in. Data handed
 * between modules can reach foreign code from any of them, so the answer is the program's. A
 * module `apart` runs where the page's data is not (server-only code): its sources do not count.
 */
export function markForeignProgram(
  modules: readonly Module[],
  apart: (module: Module) => boolean = () => false,
  runtimePath?: string,
): void {
  if (runtimePath !== undefined) {
    for (const module of modules) programRuntimePaths.set(module, runtimePath);
  }
  const any = modules.some((module) => {
    if (apart(module)) return false;
    const sources = foreignSources(module);
    return sources.imports.length > 0 || sources.globals.length > 0 || sources.codeFromText || sources.unnamed;
  });
  for (const module of modules) foreignPrograms.set(module, any);
  const own = frameworkModules(modules);
  const facts = hostFactsOf(modules.filter((module) => !apart(module) && !own.has(module)));
  for (const module of modules) programHostFacts.set(module, facts);
}

/**
 * The modules of the framework's own packages, where they are compiled with the program as the devtools are. What these do
 * with `document` or `globalThis` says nothing of the program: they hand it to no foreign code. Counted, an import of the
 * devtools made every `document.createElement(…)` of an app a call of foreign code.
 */
function frameworkModules(modules: readonly Module[]): ReadonlySet<Module> {
  const own = new Set<Module>();
  for (const module of modules) {
    for (const entry of module.imports) {
      if (entry.resolvedFile !== null && isFrameworkSpecifier(module, entry.specifier)) own.add(entry.resolvedFile);
    }
  }
  // A set gives what is added to it meanwhile, too.
  for (const module of own) {
    for (const entry of [...module.imports, ...module.exports]) {
      if (entry.resolvedFile !== null && entry.specifier?.startsWith('.') === true) own.add(entry.resolvedFile);
    }
  }
  return own;
}

/**
 * Whether the program this module belongs to lets foreign code in (`markForeignProgram`). A program
 * that does not hands nothing to foreign code, and needs no boundary or watch for it. Unknown: yes.
 */
export function inForeignProgram(module: Module): boolean {
  return foreignPrograms.get(module) ?? true;
}

/**
 * Whether foreign code may call this function, in a program that has foreign code: unless every
 * use of it is a direct call, or an argument to the host's own code (`callsHostCode`:
 * `items.map(fn)`, `setTimeout(fn)`), which calls it but hands it to no one. Anything else may
 * reach foreign code: an argument to foreign code or to a program function that may pass it on,
 * a stored value, a prop, a return, an export.
 */
export function mayBeCalledByForeign(module: Module, fn: Node): boolean {
  if (!inForeignProgram(module)) return false;
  const uses = usesOfFunction(module, fn);
  if (uses === null) return true;
  return uses.some((use) => {
    const parent = outerParent(module, use);
    if ((is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === use) return false;
    const call = passedTo(module, use);
    return call === null || !callsHostCode(module, call);
  });
}

/**
 * The call `node` is handed to: as an argument, or inside an object or array literal that is one
 * (`installRoutes([{ load: () => … }])`). Null when it goes anywhere else.
 */
function passedTo(module: Module, node: Node): Extract<Node, { type: 'CallExpression' | 'NewExpression' }> | null {
  let current = node;
  for (;;) {
    const parent = outerParent(module, current);
    if (parent === null) return null;
    if (is.CallExpression(parent) || is.NewExpression(parent)) {
      return parent.arguments.includes(current as never) ? parent : null;
    }
    if (is.Property(parent) && parent.value === current && !parent.computed) {
      const literal = outerParent(module, parent);
      if (literal === null || !is.ObjectExpression(literal)) return null;
      current = literal;
    } else if (is.ArrayExpression(parent) && parent.elements.includes(current as never)) {
      current = parent;
    } else {
      return null;
    }
  }
}

/**
 * Whether a function may run foreign code itself: it names a foreign value (`usesForeignCode`),
 * or makes a call whose callee may be foreign code (`handsToForeign`).
 */
export function mayRunForeignCode(module: Module, fn: Node): boolean {
  if (!inForeignProgram(module)) return false;
  if (usesForeignCode(module, fn)) return true;
  let found = false;
  walk(fn, {
    enter: (node, ctx) => {
      if ((is.CallExpression(node) || is.NewExpression(node)) && handsToForeign(module, node)) {
        found = true;
        ctx.stop();
      }
    },
  });
  return found;
}

/**
 * Whether the function only runs inside the stretch of code that uses it: every use is a direct
 * call, or an argument to a known method of a value foreign code did not make (`items.map(fn)`),
 * each of which calls its callback before it returns. Otherwise it may begin a stretch of its own
 * (`setTimeout(fn)`, a listener, foreign code calling it), whose end is a boundary at which what
 * foreign code changed shows (`callbacks.ts`).
 */
export function runsInItsCaller(module: Module, fn: Node): boolean {
  const uses = usesOfFunction(module, fn);
  if (uses === null) return false;
  return uses.every((use) => {
    const parent = outerParent(module, use);
    if (!is.CallExpression(parent) && !is.NewExpression(parent)) return false;
    if (unwrapExpression(parent.callee) === use) return true;
    if (!parent.arguments.includes(use as never) || handsToForeign(module, parent)) return false;
    const callee = unwrapExpression(parent.callee);
    return is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.property)
      && methodFact(callee.property.name) !== undefined;
  });
}

/** The nodes through which `fn` is used: the function itself, or every reference of its name. */
function usesOfFunction(module: Module, fn: Node): Node[] | null {
  const parent = outerParent(module, fn);
  let name: Node | null = null;
  if (is.FunctionDeclaration(fn) && fn.id !== null) name = fn.id;
  else if (is.VariableDeclarator(parent) && parent.init !== null && unwrapExpression(parent.init) === fn && is.Identifier(parent.id)) {
    name = parent.id;
  }
  if (name === null) return [fn];
  const binding = module.bindingOf(name);
  if (binding === null) return null;
  // `export function f`: other code may call it.
  for (const ancestor of module.ancestors(name)) {
    if (is.ExportNamedDeclaration(ancestor) || is.ExportDefaultDeclaration(ancestor)) return null;
    if (is.Program(ancestor) || is.BlockStatement(ancestor)) break;
  }
  if (binding.references.some((reference) => reference.isWrite)) return null;
  return binding.references.filter((reference) => !reference.inTypePosition).map((reference) => reference.node);
}

/** Whether a call's callee is the host's own code: a host global's function (`setTimeout`,
 * `console.log`), or a known method of a value foreign code did not make (`items.map`). Not a
 * program function, which may pass on what it is given.
 */
export function callsHostCode(module: Module, call: Node): boolean {
  if (!is.CallExpression(call) && !is.NewExpression(call)) return false;
  if (handsToForeign(module, call)) return false;
  const callee = unwrapExpression(call.callee);
  return !(is.Identifier(callee) && programFunctionOf(module, callee) !== null);
}

/**
 * Whether a call may hand what it names to foreign code, which may keep it: unless its callee is
 * provably the program's own function, a host's global function (`console.log`, `JSON.stringify`),
 * or a known method on a value that is not foreign (decided by its name, `wiki/rules.md`, rule 3).
 * A callee that cannot be traced (a parameter, a prop, a call's result, an unfamiliar method) may
 * be foreign code, so it counts as foreign: its arguments become touchable (`runtime`, `ForeignCode`).
 */
export function handsToForeign(module: Module, operation: Node): boolean {
  if (is.TaggedTemplateExpression(operation)) return inForeignProgram(module) && foreignCallee(module, operation.tag);
  if (!is.CallExpression(operation) && !is.NewExpression(operation)) return false;
  // A program with no foreign code anywhere has nothing to hand anything to.
  if (!inForeignProgram(module)) return false;
  if (is.Super(operation.callee)) return true;
  return foreignCallee(module, operation.callee);
}

/**
 * Whether a call that may run foreign code (`handsToForeign`) names some: its callee, or what it is
 * called on, holds what foreign code made. The runtime is told so. A callee nobody can trace
 * (`props.onPick(item)`) is most often the program's own function, and there the runtime decides,
 * by whether the function came from foreign code (`runtime/src/mutation.ts`, `runsForeignCode`).
 */
export function namesForeignCallee(module: Module, operation: Node): boolean {
  if (is.TaggedTemplateExpression(operation)) return mayBeForeign(module, operation.tag);
  if (!is.CallExpression(operation) && !is.NewExpression(operation)) return false;
  return is.Super(operation.callee) || mayBeForeign(module, operation.callee);
}

/** Whether calling `callee` may run foreign code (`handsToForeign`). */
function foreignCallee(module: Module, node: Node): boolean {
  const callee = unwrapExpression(node);
  if (is.Identifier(callee)) {
    const reference = module.referenceOf(callee);
    const binding = reference?.binding;
    if (binding === undefined) return true;
    if (binding === null) return foreignGlobal(module, callee.name);
    return programFunction(binding) === null && !frameworkImport(binding) && !frameworkMade(binding);
  }
  if (is.MemberExpression(callee)) {
    if (mayBeForeign(module, callee.object)) return true;
    // `console.log(x)`, `JSON.stringify(x)`, `document.body.append(node)`: a host's own function.
    // Not `globalThis.sdk(x)`: through the global object, the global `sdk` (`hostPath`).
    if (hostPath(module, callee)) return false;
    const root = rootIdentifier(callee.object);
    const rootBinding = root === null ? undefined : module.referenceOf(root)?.binding;
    // `router.navigate(x)`: the framework's own.
    if (rootBinding !== undefined && rootBinding !== null && frameworkImport(rootBinding)) return false;
    const name = !callee.computed && is.Identifier(callee.property) ? callee.property.name : null;
    // A known name decides (`wiki/rules.md`, rule 3): an array's or a string's method, or a
    // promise's, on a value foreign code did not make.
    if (name !== null && (methodFact(name) !== undefined || PROMISE_METHODS.has(name))) return false;
    return !programMethod(module, callee);
  }
  // `(() => item)()`: a function written here is the program's own.
  if (is.Function(callee)) return false;
  // `(ready ? save : sdk.save)(x)`, `(0, sdk.save)(x)`: whichever may be called.
  if (is.ConditionalExpression(callee)) return foreignCallee(module, callee.consequent) || foreignCallee(module, callee.alternate);
  if (is.LogicalExpression(callee)) return foreignCallee(module, callee.left) || foreignCallee(module, callee.right);
  if (is.SequenceExpression(callee)) return foreignCallee(module, callee.expressions.at(-1)!);
  return true;
}

/** A promise's methods: they call what they are given later, and keep nothing else of it. */
const PROMISE_METHODS = new Set(['then', 'catch', 'finally']);

/**
 * `store.add()` where `store` is only ever an object literal of the program that defines `add`
 * as a function, and nothing can replace it: every use of `store` is a member of it, and none
 * assigns that member. The program's own code, as a function declaration is.
 */
function programMethod(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  const object = unwrapExpression(member.object);
  if (!is.Identifier(object) || member.computed || !is.Identifier(member.property)) return false;
  const local = module.referenceOf(object)?.binding;
  if (local === undefined || local === null) return false;
  const binding = importOf(local) === undefined ? local : importedDefinition(local);
  if (binding === null) return false;
  const name = member.property.name;
  const values = valuesOf(binding);
  const defines = (value: Node) => {
    const literal = unwrapExpression(value);
    if (is.ObjectExpression(literal)) {
      // The last entry naming it wins, and a spread may name it.
      for (let index = literal.properties.length - 1; index >= 0; index--) {
        const property = literal.properties[index]!;
        if (!is.Property(property)) return false;
        if (property.computed || !is.Identifier(property.key) || property.key.name !== name) continue;
        return property.kind === 'init' && is.Function(unwrapExpression(property.value as Node));
      }
      return false;
    }
    if (is.NewExpression(literal)) {
      return resolveConstructedClass(binding.file, literal, name) !== null;
    }
    return false;
  };
  if (values.length === 0 || !values.every(defines)) return false;
  // Its uses in every module, through each import of it. A reassignment is one of `values`.
  return binding.findReferences().every((reference) => {
    if (reference.inTypePosition || reference.isWrite) return true;
    const parent = outerParent(reference.file, reference.node);
    if (parent === null || !is.MemberExpression(parent) || parent.object !== reference.node) {
      // An import or export of the name moves it, and changes nothing in it.
      return parent !== null && (is.ExportSpecifier(parent) || is.ImportSpecifier(parent));
    }
    const assigned = reference.file.parentOf(parent);
    const naming = !parent.computed && is.Identifier(parent.property) ? parent.property.name : null;
    return !(assigned !== null && is.AssignmentExpression(assigned) && assigned.left === parent && (naming === null || naming === name));
  });
}

/** The identifier at the root of a member chain: `document` in `document.body.append`. */
/**
 * Whether a member path names a host's own value, by the global it starts from: `console.log`,
 * `document.body.append`, `window.console.log`. The global object (`globalThis`, `window`,
 * `self`) is looked through: `globalThis.sdk.run` starts from the global `sdk`, which no host
 * defines, and so does `window['sdk']`. A path through a computed name it cannot read is no host's.
 */
export function hostPath(module: Module, expression: Node): boolean {
  const path = hostSteps(module, expression);
  return path !== null && hostMember(module, path) === 'host';
}

/**
 * The path a member read names from a host global, after the global object (`window.document.sdk`
 * is `['document', 'sdk']`), or null when it starts elsewhere: a binding, a global no host defines,
 * the global object itself. A computed name it cannot read ends the path with `'*'`.
 */
export function hostSteps(module: Module, expression: Node): string[] | null {
  const steps: Extract<Node, { type: 'MemberExpression' }>[] = [];
  let current = unwrapExpression(expression);
  while (is.MemberExpression(current)) {
    steps.unshift(current);
    current = unwrapExpression(current.object);
  }
  if (!is.Identifier(current) || module.referenceOf(current)?.binding !== null) return null;
  let name = current.name;
  let index = 0;
  while (GLOBAL_OBJECTS.has(name) && index < steps.length) {
    const property = memberName(steps[index]!);
    if (property === null) return null;
    name = property;
    index++;
  }
  if (GLOBAL_OBJECTS.has(name) || !isHostGlobal(name)) return null;
  const path = [name];
  for (; index < steps.length; index++) {
    const property = memberName(steps[index]!);
    path.push(property ?? '*');
    if (property === null) break;
  }
  return path;
}

/**
 * What a host path holds, by what the program does with it. No list of what browsers define is
 * kept: a member is the browser's (`'host'`) unless the program writes it (then it holds what was
 * written, from every module), lets the object it belongs to escape (`const d = document`, a call
 * given `document.body`), or runs code from text, which can attach anything unseen; those two are
 * `'unknown'`, and get the general handling. The global itself (`document`) is decided as a global.
 * The one assumption: code the compiler never sees at all (a `<script>` tag) defines globals, on
 * the global object, rather than members of other browser objects.
 */
function hostMember(module: Module, path: readonly string[]): 'host' | 'unknown' | readonly HostWrite[] {
  if (path.length === 1) return 'host';
  const facts = programHostFacts.get(module) ?? hostFactsOf([module]);
  // `Math.min`: the language's, wherever `window` went. Only a write of the program's own puts something else there. Without
  // this, one `listen(window)` made each `Math.min(a, b)` a run of foreign code, after which everything is compared.
  if (path.length === 2 && path[1] !== '*' && LANGUAGE_NAMESPACES.has(path[0]!)) return facts.writes.get(path.join('.')) ?? 'host';
  if (facts.codeFromText || facts.globalObjectEscapes || path.includes('*')) return 'unknown';
  for (let length = 1; length <= path.length; length++) {
    if (facts.escaped.has(path.slice(0, length).join('.'))) return 'unknown';
  }
  for (let length = path.length; length >= 2; length--) {
    const written = facts.writes.get(path.slice(0, length).join('.'));
    if (written !== undefined) return written;
  }
  return 'host';
}

/** A write the program makes to a host path, and the module it is in. */
interface HostWrite {
  readonly module: Module;
  readonly value: Node;
}

/** What a program does with host paths (`hostMember`), from all its modules. */
interface HostFacts {
  readonly codeFromText: boolean;
  /** `foo(window)`: anything may be attached to the global object. */
  readonly globalObjectEscapes: boolean;
  readonly escaped: Set<string>;
  readonly writes: Map<string, HostWrite[]>;
}

const programHostFacts = new WeakMap<Module, HostFacts>();

function hostFactsOf(modules: readonly Module[]): HostFacts {
  const facts: HostFacts = { codeFromText: false, globalObjectEscapes: false, escaped: new Set(), writes: new Map() };
  let globalObjectEscapes = false;
  let codeFromText = false;
  for (const module of modules) {
    if (runsCodeFromText(module)) codeFromText = true;
    walk(module.program, {
      enter: (node) => {
        if (!is.MemberExpression(node) && !is.Identifier(node)) return;
        const parent = outerParent(module, node);
        // The outermost link of a path: its links are its own.
        if (parent !== null && is.MemberExpression(parent) && unwrapExpression(parent.object) === node) return;
        if (is.Identifier(node)) {
          const reference = module.referenceOf(node);
          if (reference === null || reference.binding !== null || reference.inTypePosition) return;
          if (GLOBAL_OBJECTS.has(node.name)) {
            if (escapes(module, node, parent)) globalObjectEscapes = true;
            return;
          }
        }
        const path = hostSteps(module, node);
        if (path === null) return;
        if (parent !== null && is.AssignmentExpression(parent) && parent.left === node) {
          if (path.length < 2) return;
          const star = path.indexOf('*');
          if (star !== -1) facts.escaped.add(path.slice(0, star).join('.'));
          else {
            const key = path.join('.');
            facts.writes.set(key, [...facts.writes.get(key) ?? [], { module, value: parent.right }]);
          }
          return;
        }
        if (escapes(module, node, parent)) facts.escaped.add(path.filter((step) => step !== '*').join('.'));
      },
    });
  }
  return { ...facts, codeFromText, globalObjectEscapes };
}

/** Whether a module names `eval` or `Function`, by name or through the global object. */
function runsCodeFromText(module: Module): boolean {
  for (const reference of unresolvedReferences(module)) {
    if (!reference.inTypePosition && CODE_FROM_TEXT.has(reference.name)) return true;
  }
  let found = false;
  walk(module.program, {
    enter: (node, ctx) => {
      if (!is.MemberExpression(node)) return;
      const object = unwrapExpression(node.object);
      const name = memberName(node);
      if (is.Identifier(object) && GLOBAL_OBJECTS.has(object.name) && module.referenceOf(object)?.binding === null
        && name !== null && CODE_FROM_TEXT.has(name)) {
        found = true;
        ctx.stop();
      }
    },
  });
  return found;
}

/**
 * Whether a host path is used as a value something else may keep: anything but the object of a
 * member, a callee, an assignment's target, or the operand of `typeof`, `delete` or `void`.
 */
function escapes(module: Module, node: Node, parent: Node | null): boolean {
  if (parent === null || is.ExpressionStatement(parent)) return false;
  if ((is.CallExpression(parent) || is.NewExpression(parent)) && unwrapExpression(parent.callee) === node) return false;
  if (is.TaggedTemplateExpression(parent) && parent.tag === node) return false;
  if (is.AssignmentExpression(parent) && parent.left === node) return false;
  if (is.UnaryExpression(parent) && ['typeof', 'delete', 'void'].includes(parent.operator)) return false;
  if (is.UpdateExpression(parent)) return false;
  // A comparison or a test reads it, and keeps nothing.
  if (is.BinaryExpression(parent) || is.IfStatement(parent) || is.ConditionalExpression(parent) && parent.test === node) return false;
  if (is.LogicalExpression(parent) && is.ExpressionStatement(outerParent(module, parent))) return false;
  return !onlyReadFrom(module, parent);
}

/** `const page = document`, where the name is used for nothing but to read or call a member of it: `page.querySelector('p')`. */
function onlyReadFrom(module: Module, parent: Node): boolean {
  if (!is.VariableDeclarator(parent) || !is.Identifier(parent.id)) return false;
  const declaration = module.parentOf(parent);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const' || is.ExportNamedDeclaration(module.parentOf(declaration))) return false;
  const name = parent.id;
  const binding = module.bindings.find((candidate) => candidate.declarations[0] === name);
  return binding !== undefined && binding.references.every((reference) => {
    if (reference.inTypePosition) return true;
    const member = outerParent(module, reference.node);
    if (!is.MemberExpression(member) || unwrapExpression(member.object) !== reference.node || memberName(member) === null) return false;
    const use = outerParent(module, member);
    if ((is.CallExpression(use) || is.NewExpression(use)) && unwrapExpression(use.callee) === member) return true;
    // `page.title`, compared or tested. Anything else may keep the member, write to it, or write below it.
    return use !== null && (is.BinaryExpression(use) || is.IfStatement(use) || is.ExpressionStatement(use) || is.UnaryExpression(use) && use.operator !== 'delete');
  });
}

/** A member's name when the code spells it: `a.b`, `a['b']`. */
function memberName(member: Extract<Node, { type: 'MemberExpression' }>): string | null {
  if (!member.computed) return is.Identifier(member.property) ? member.property.name : null;
  return is.Literal(member.property) && typeof member.property.value === 'string' ? member.property.value : null;
}

function rootIdentifier(node: Node): Extract<Node, { type: 'Identifier' }> | null {
  let current = unwrapExpression(node);
  while (is.MemberExpression(current)) current = unwrapExpression(current.object);
  return is.Identifier(current) ? current : null;
}

export function unwrapExpression(node: Node): Node {
  let current = node;
  while (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current) || is.TSAsExpression(current)
    || is.TSSatisfiesExpression(current) || is.ChainExpression(current)) current = current.expression;
  return current;
}

/** Whether every use of `binding` in `code` is the callee of a call: a function only called there. */
export function onlyCalled(module: Module, code: Node, binding: Binding): boolean {
  let only = true;
  walk(code, {
    enter: (node, ctx) => {
      if (!is.Identifier(node) || module.referenceOf(node)?.binding !== binding) return;
      const parent = module.parentOf(node);
      if (parent === null || !(is.CallExpression(parent) || is.NewExpression(parent)) || parent.callee !== node) {
        only = false;
        ctx.stop();
      }
    },
  });
  return only;
}

/**
 * The program names a call hands over, which foreign code may keep: those in its arguments, inside
 * literals too (`init({ state })`). Not inside a callback: foreign code gets a callback's data only
 * by calling it, so what the callback returns is handed when it returns, and what it gives foreign
 * code otherwise goes through another foreign call or a store (`callbacks.ts`, `runtime`).
 */
export function handedNames(module: Module, call: Node): Binding[] {
  if (!is.CallExpression(call) && !is.NewExpression(call)) return [];
  const names: Binding[] = [];
  for (const argument of call.arguments) {
    walk(argument, {
      enter: (node, ctx) => {
        if (is.Function(node) || is.ClassExpression(node)) {
          ctx.skip();
          return;
        }
        if (!is.Identifier(node)) return;
        const reference = module.referenceOf(node);
        const binding = reference?.binding;
        if (reference === undefined || reference === null || reference.inTypePosition || binding === null || binding === undefined) return;
        if (!names.includes(binding)) names.push(binding);
      },
    });
  }
  return names;
}

/**
 * Whether the identifier names something foreign: a name holding a foreign value, or a global no
 * host defines, or code from text.
 */
function foreignName(module: Module, identifier: Extract<Node, { type: 'Identifier' }>): boolean {
  const reference = module.referenceOf(identifier);
  if (reference === undefined || reference === null || reference.inTypePosition) return false;
  if (reference.binding !== null) return holdsForeignValue(reference.binding);
  return foreignGlobal(module, identifier.name);
}

/** `window.makeBox`, `globalThis.$`: a global no host defines, through the global object. */
export function foreignGlobalMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  if (!is.Identifier(member.object) || !GLOBAL_OBJECTS.has(member.object.name)) return false;
  if (module.referenceOf(member.object)?.binding !== null) return false;
  if (member.computed) return !is.Literal(member.property) || typeof member.property.value !== 'string'
    || foreignGlobal(module, member.property.value);
  return is.Identifier(member.property) && foreignGlobal(module, member.property.name);
}

/**
 * A global no host defines (`host-globals.ts`), or one that runs code from text. A global the
 * module itself writes holds what it writes: foreign only if that is.
 */
export function foreignGlobal(module: Module, name: string): boolean {
  if (CODE_FROM_TEXT.has(name)) return true;
  if (isHostGlobal(name)) return false;
  let known = globalVerdicts.get(module);
  if (known === undefined) {
    known = new Map();
    globalVerdicts.set(module, known);
  }
  const cached = known.get(name);
  if (cached !== undefined) return cached;
  // A write naming the global itself (`count = count + 1`) holds what it held.
  known.set(name, false);
  const written = globalWrites(module, name);
  const verdict = written === null || written.some((value) => mayBeForeign(module, value));
  known.set(name, verdict);
  return verdict;
}

const globalVerdicts = new WeakMap<Module, Map<string, boolean>>();

/** The values a module stores into a global (`count = 1`, `window.count = 1`), or null if none. */
function globalWrites(module: Module, name: string): readonly Node[] | null {
  let known = globalWriteLists.get(module);
  if (known === undefined) {
    known = findGlobalWrites(module);
    globalWriteLists.set(module, known);
  }
  return known.get(name) ?? null;
}

/**
 * Asked for each global that a module names (`certainlyForeign`). One walk answers for all of them: a walk for each name
 * made a library's file, copied into an app, take a fifth longer.
 */
const globalWriteLists = new WeakMap<Module, ReadonlyMap<string, readonly Node[]>>();

function findGlobalWrites(module: Module): ReadonlyMap<string, readonly Node[]> {
  const values = new Map<string, Node[]>();
  for (const { left, right } of findAll(module.program, 'AssignmentExpression')) {
    const name = writtenGlobal(module, left);
    if (name === null) continue;
    const others = values.get(name);
    if (others === undefined) {
      values.set(name, [right]);
    } else {
      others.push(right);
    }
  }
  return values;
}

/** The global that an assignment to `left` writes: `count`, or the `count` of `window.count`. */
function writtenGlobal(module: Module, left: Node): string | null {
  if (is.Identifier(left)) {
    return module.referenceOf(left)?.binding === null ? left.name : null;
  }
  const writes = is.MemberExpression(left) && !left.computed && is.Identifier(left.object) && GLOBAL_OBJECTS.has(left.object.name)
    && module.referenceOf(left.object)?.binding === null && is.Identifier(left.property);
  return writes ? left.property.name : null;
}

/**
 * Calls `found` for each foreign name in `code` (null: a foreign global or code from text), and,
 * when `transitive`, in the program functions `code` names. Stops when `found` returns false.
 */
function visitForeign(
  module: Module,
  code: Node,
  transitive: boolean,
  found: (binding: Binding | null) => boolean,
  seen = new Set<Node>([code]),
): boolean {
  let going = true;
  walk(code, {
    enter: (node, ctx) => {
      if (!going) {
        ctx.stop();
        return;
      }
      if (is.MemberExpression(node) && foreignGlobalMember(module, node)) {
        if (!found(null)) going = false;
        return;
      }
      if (is.ImportExpression(node) && loadsForeign(module, node) && takesLoaded(module, node)) {
        if (!found(null)) going = false;
        return;
      }
      if (!is.Identifier(node)) return;
      const reference = module.referenceOf(node);
      if (reference === undefined || reference === null || reference.inTypePosition) return;
      const binding = reference.binding;
      const foreign = binding === null ? foreignGlobal(module, node.name) : !reference.isWrite && holdsForeignValue(binding);
      if (foreign && !found(binding)) {
        going = false;
        ctx.stop();
        return;
      }
      if (!transitive || binding === null) return;
      const named = programFunction(binding);
      if (named === null || seen.has(named.fn)) return;
      seen.add(named.fn);
      if (!visitForeign(named.module, named.fn, true, found, seen)) {
        going = false;
        ctx.stop();
      }
    },
  });
  return going;
}

export function programFunctionOf(module: Module, identifier: Node): { readonly module: Module; readonly fn: Node } | null {
  const binding = module.referenceOf(identifier)?.binding;
  return binding === undefined || binding === null ? null : programFunction(binding);
}

/** The program function a name declares: `function f() {}` or `const f = () => …`, imported or not. */
function programFunction(binding: Binding): { readonly module: Module; readonly fn: Node } | null {
  const definition = importOf(binding) === undefined ? binding : importedDefinition(binding);
  if (definition === null) return null;
  const name = definition.declarations[0];
  if (name === undefined) return null;
  const parent = definition.file.parentOf(name);
  if (parent !== null && is.FunctionDeclaration(parent) && parent.id === name) return { module: definition.file, fn: parent };
  const declarator = variableDeclaration(definition);
  if (declarator !== null && declarator.id === name && declarator.init !== null && is.Function(declarator.init)) {
    return { module: definition.file, fn: declarator.init };
  }
  return null;
}

/**
 * What the name is given: its initializer, each assignment's right side, and the list a
 * `for … of` declaring it iterates.
 */
function valuesOf(binding: Binding): Node[] {
  const values: Node[] = [];
  const module = binding.file;
  const declarator = variableDeclaration(binding);
  if (declarator !== null) {
    if (declarator.init !== null) values.push(declarator.init);
    const declaration = module.parentOf(declarator);
    const loop = declaration === null ? null : module.parentOf(declaration);
    if (loop !== null && is.ForOfStatement(loop) && loop.left === declaration) values.push(loop.right);
  }
  for (const reference of binding.references) {
    if (!reference.isWrite) continue;
    const parent = module.parentOf(reference.node);
    if (parent !== null && is.AssignmentExpression(parent) && parent.left === reference.node) values.push(parent.right);
    if (parent !== null && is.ForOfStatement(parent) && parent.left === reference.node) values.push(parent.right);
  }
  return values;
}

/**
 * Values stored into the name's data: the right side of `name.a.b = value`, and the arguments of
 * a method called on it (`name.items.push(value)`, `name.map.set(key, value)`), which may keep them.
 */
function storesInto(binding: Binding): Node[] {
  const stored: Node[] = [];
  for (const reference of binding.references) {
    if (reference.inTypePosition || reference.isWrite) continue;
    let node: Node = reference.node;
    let parent = binding.file.parentOf(node);
    while (parent !== null && is.MemberExpression(parent) && parent.object === node) {
      node = parent;
      parent = binding.file.parentOf(node);
    }
    if (node === reference.node || parent === null) continue;
    if (is.AssignmentExpression(parent) && parent.left === node) stored.push(parent.right);
    if (is.CallExpression(parent) && parent.callee === node) stored.push(...parent.arguments);
  }
  return stored;
}

/**
 * A parameter of a function foreign code calls (an argument of a call whose callee may be
 * foreign: `lib.on('x', (item) => …)`, `promise.then((value) => …)` on a foreign promise), or
 * the binding of a `catch` whose `try` may run foreign code: foreign code supplies its value.
 */
function givenByForeignCode(binding: Binding): boolean {
  const module = binding.file;
  const name = binding.declarations[0];
  if (name === undefined) return false;
  for (const ancestor of module.ancestors(name)) {
    if (is.CatchClause(ancestor)) {
      const handler = ancestor;
      const statement = module.parentOf(handler);
      return statement !== null && is.TryStatement(statement) && usesForeignCode(module, statement.block);
    }
    if (is.Function(ancestor)) {
      if (!ancestor.params.some((param) => param.start <= name.start && name.end <= param.end)) return false;
      const call = module.parentOf(ancestor);
      if (call === null || !(is.CallExpression(call) || is.NewExpression(call)) || !call.arguments.includes(ancestor as never)) return false;
      const callee = call.callee;
      if (is.Identifier(callee) && programFunctionOf(module, callee) !== null) return false;
      return mayBeForeign(module, callee);
    }
  }
  return false;
}

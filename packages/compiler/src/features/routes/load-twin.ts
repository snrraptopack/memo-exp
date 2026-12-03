/**
 * Load twins (`wiki/compiler/routes.md`, "What loads first"). A page's copy of a route module
 * leaves out an import it reads nothing from, but what loading that module did must still happen
 * first (`load-effects.ts`). A component making a formatter at its top level
 * (`const date = new Intl.DateTimeFormat(…)`) made every page of the module download the whole
 * component for that one call.
 *
 * Such a module is printed in two (`twinNames` in `load-effects.ts` decides which can be):
 *
 *     ./src/AnalysesBoard.aw-0load.tsx   const date = new Intl.DateTimeFormat(…); export { date };
 *     ./src/AnalysesBoard.tsx            …the rest; import "./AnalysesBoard.aw-0load.tsx";
 *                                        import { date } from "./AnalysesBoard.aw-0load.tsx";
 *
 * The module imports its twin after all its other imports, so the work runs where it ran: after
 * them, before the rest of the module, which only declares. A copy reading nothing of the module
 * imports what the module's imports did and then the twin: the work runs once, in the same order,
 * and the page downloads none of the component.
 */
import { b, walk, type ImportAttribute, type Node, type WalkContext } from 'yuku';
import { is } from 'yuku/utils';
import { copy } from '../../core/emit/copy';
import { stringLiteral } from '../../core/emit/quote';
import { frameworkQuiet, type LoadedInstead } from './load-effects';
import { declaredNames, referencedNames, TYPE_ROOTS } from './route-modules';

type Program = Extract<Node, { type: 'Program' }>;
type Statement = Program['body'][number];

export type { LoadTwin } from './load-effects';

/** A module printed in two: the module, and its load twin. */
export interface LoadTwinTrees {
  readonly module: Program;
  readonly twin: Program;
}

/**
 * `tree`, the compiled module, with the declarations of `names` moved to its twin, which the
 * module imports from `twinSpecifier` after its other imports. The twin exports what the module
 * reads back and what it exported. It imports `after` first (`LoadTwin.after`), so it runs once
 * what the module's imports did has finished, as the module's top level did.
 *
 * The compiled declarations may read the framework's imports that compiling added
 * (`_data.whenSourceInputs(…)` of `@auwla/data`): the twin imports what it reads of those too.
 * They only declare (`frameworkQuiet`), so loading them earlier or twice changes nothing.
 *
 * Null when the compiled module no longer allows it, checked again because compiling may change
 * what `load-effects.ts` saw: the declarations of `names` declare another name too, or read
 * another of the module's names, or something else assigns one. The caller then prints a twin
 * that loads the whole module (`wholeTwin`), as a copy did before.
 */
export function loadTwinTrees(
  tree: Program,
  names: readonly string[],
  twinSpecifier: string,
  after: readonly LoadedInstead[],
): LoadTwinTrees | null {
  const wanted = new Set(names);
  const known = new Set(tree.body.flatMap((statement) => declaredNames(statement)));
  const moved: Statement[] = [];
  const kept: Statement[] = [];
  let framed = false;
  for (const statement of tree.body) {
    const declared = declaredNames(statement);
    if (!declared.some((name) => wanted.has(name))) {
      kept.push(statement);
      framed ||= opensFrame(statement);
      continue;
    }
    // Inside the frame the compiler opened for the module's top level, it ran with what the frame
    // tracks (`_data.whenSourceInputs(…)` asks whether a source computation is running); the twin
    // would run it outside.
    if (framed || !holdable(statement) || !declared.every((name) => wanted.has(name))) return null;
    moved.push(statement);
  }
  if (new Set(moved.flatMap((statement) => declaredNames(statement))).size !== wanted.size) return null;
  const quiet = frameworkImports(kept);
  const read = new Set(moved.flatMap((statement) => [...valueReads(statement, known)]));
  if ([...read].some((name) => !wanted.has(name) && !quiet.has(name))) return null;
  if (kept.some((statement) => assignsAny(statement, wanted))) return null;

  const exported = moved.flatMap((statement) => statement.type === 'ExportNamedDeclaration' ? declaredNames(statement) : []);
  const readBack = new Set(exported);
  for (const statement of kept) for (const name of referencedNames(statement, wanted)) readBack.add(name);

  const twinBody = [
    ...after.map(({ specifier, attributes }) => bareImport(specifier, attributes)),
    ...importsOf(quiet, read),
    ...moved.map((statement) => statement.type === 'ExportNamedDeclaration' ? statement.declaration as Statement : statement),
  ];
  if (readBack.size > 0) twinBody.push(namedExport([...readBack]));
  const moduleBody = [...kept];
  if (exported.length > 0) moduleBody.push(namedExport(exported));
  // Last, so it runs after every other import. Without names too: a TypeScript build erases an
  // import whose names the module reads only as types, and the twin must still run.
  moduleBody.push(bareImport(twinSpecifier));
  if (readBack.size > 0) moduleBody.push(namedImport([...readBack], twinSpecifier));
  return { module: { ...tree, body: moduleBody }, twin: { ...tree, body: twinBody } };
}

/** A twin that loads the whole module, which then does what it did as it loads. */
export function wholeTwin(tree: Program, moduleSpecifier: string): Program {
  return { ...tree, body: [bareImport(moduleSpecifier)] };
}

/** A declaration a twin can hold, as `twinDeclaration` in `load-effects.ts` allows. */
function holdable(statement: Statement | Node): boolean {
  switch (statement.type) {
    case 'VariableDeclaration': {
      const kind = (statement as Extract<Node, { type: 'VariableDeclaration' }>).kind;
      return kind === 'const' || kind === 'let';
    }
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      return true;
    case 'ExportNamedDeclaration': {
      const declaration = (statement as Extract<Node, { type: 'ExportNamedDeclaration' }>).declaration;
      return declaration != null && holdable(declaration);
    }
    default:
      return false;
  }
}

/**
 * Whether a top-level statement opens a frame the statements after it run in, as the compiler
 * opens one for a module's state (`const _sharedFrame = _sharedScope.enter();`,
 * `features/state/shared-dom.ts`) or a computation (`_computation.begin(true);`): it calls an
 * `enter` or `begin` method as the module loads, not inside a function.
 */
function opensFrame(statement: Node): boolean {
  let opens = false;
  walk(statement, {
    enter(node, context) {
      if (opens || node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return context.skip();
      if (node.type !== 'CallExpression') return;
      const callee = (node as { callee: Node }).callee as { type: string; computed?: boolean; property?: Node };
      const method = callee.type === 'MemberExpression' && callee.computed !== true && callee.property != null && is.Identifier(callee.property) ? callee.property.name : null;
      opens = method === 'enter' || method === 'begin';
    },
  });
  return opens;
}

/**
 * The top-level names of `known` that `node` reads as values. By name, so an inner binding of the
 * same name counts too, which only costs the split. A property's name (`date.format`,
 * `{ month: … }`) is no read.
 */
function valueReads(node: Node, known: ReadonlySet<string>, read = new Set<string>()): Set<string> {
  walk(node, {
    enter(child, context) {
      if (TYPE_ROOTS.has(child.type)) return context.skip();
      if (child.type === 'TSAsExpression' || child.type === 'TSSatisfiesExpression' || child.type === 'TSTypeAssertion') {
        // The value is the expression; the rest is its type.
        valueReads((child as { expression: Node }).expression, known, read);
        return context.skip();
      }
      if (is.Identifier(child) && known.has(child.name) && !propertyName(context)) read.add(child.name);
    },
  });
  return read;
}

/** The names the framework's value imports among `statements` declare, with each one's import. */
function frameworkImports(statements: readonly Statement[]): Map<string, Extract<Statement, { type: 'ImportDeclaration' }>> {
  const imports = new Map<string, Extract<Statement, { type: 'ImportDeclaration' }>>();
  for (const statement of statements) {
    if (!is.ImportDeclaration(statement) || statement.importKind === 'type' || !frameworkQuiet(String(statement.source.value))) continue;
    for (const specifier of statement.specifiers) imports.set(specifier.local.name, statement);
  }
  return imports;
}

/** Imports of the names of `read` that `imports` declare, each as its own import declared it. */
function importsOf(imports: ReadonlyMap<string, Extract<Statement, { type: 'ImportDeclaration' }>>, read: ReadonlySet<string>): Statement[] {
  const byImport = new Map<Extract<Statement, { type: 'ImportDeclaration' }>, string[]>();
  for (const name of read) {
    const declaration = imports.get(name);
    if (declaration !== undefined) byImport.set(declaration, [...byImport.get(declaration) ?? [], name]);
  }
  // Copied: printing changes nodes in place, and the module keeps its own.
  return [...byImport].map(([declaration, names]) => copy({
    ...declaration,
    specifiers: declaration.specifiers.filter((specifier) => names.includes(specifier.local.name)),
  }) as Statement);
}

function propertyName(context: WalkContext): boolean {
  const parent = context.parent as { type: string; computed?: boolean; shorthand?: boolean } | null;
  if (parent == null || parent.computed === true) return false;
  if (parent.type === 'MemberExpression') return context.key === 'property';
  const keyed = parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition' || parent.type === 'AccessorProperty';
  return keyed && context.key === 'key' && parent.shorthand !== true;
}

/**
 * Whether `node` assigns one of `names`. By name, so an inner binding of the same name counts too,
 * which only costs the split; a pattern counts every name in it.
 */
function assignsAny(node: Node, names: ReadonlySet<string>): boolean {
  let found = false;
  const targets = (target: Node): void => {
    if (is.Identifier(target)) found ||= names.has(target.name);
    else if (target.type !== 'MemberExpression' && target.type !== 'VariableDeclaration') {
      walk(target, { enter: (child) => { if (is.Identifier(child)) found ||= names.has(child.name); } });
    }
  };
  walk(node, {
    enter(child, context) {
      if (found) return context.skip();
      if (child.type === 'AssignmentExpression') targets((child as { left: Node }).left);
      else if (child.type === 'UpdateExpression') targets((child as { argument: Node }).argument);
      else if (child.type === 'ForInStatement' || child.type === 'ForOfStatement') targets((child as { left: Node }).left);
    },
  });
  return found;
}

function bareImport(specifier: string, attributes: readonly ImportAttribute[] = []): Statement {
  // Copied: the attributes are the source module's nodes, which printing changes in place.
  return b.ImportDeclaration({
    specifiers: [], source: stringLiteral(specifier), attributes: attributes.map((attribute) => copy(attribute) as ImportAttribute), importKind: 'value', phase: null,
  }) as Statement;
}

function namedImport(names: readonly string[], specifier: string): Statement {
  return b.ImportDeclaration({
    specifiers: names.map((name) => b.ImportSpecifier({ imported: b.Identifier({ name }), local: b.Identifier({ name }), importKind: 'value' })),
    source: stringLiteral(specifier),
    attributes: [], importKind: 'value', phase: null,
  }) as Statement;
}

function namedExport(names: readonly string[]): Statement {
  return b.ExportNamedDeclaration({
    declaration: null, source: null, attributes: [], exportKind: 'value',
    specifiers: names.map((name) => b.ExportSpecifier({ local: b.Identifier({ name }), exported: b.Identifier({ name }), exportKind: 'value' })),
  }) as Statement;
}

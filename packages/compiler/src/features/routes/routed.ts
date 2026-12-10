/**
 * `$routed` preparations (`wiki/compiler/routes.md`, "Preparations"; `docs/16-routed.md`).
 *
 *     export function Story() {                         $registerRoutedPreparation({ id: "./Story.tsx#routed:Story:0",
 *       const story = $routed(({ params }) => …);          server: false, prepare: ({ params }) => … });
 *       return <h1>{story.title}</h1>;                   export function Story() {
 *     }                                                    const story = $readRoutedPreparation("./Story.tsx#routed:Story:0");
 *
 * The router runs a route's preparations before the route commits (`router/src/preparation.ts`),
 * so the component reads a value that is already there. The callback moves to the top of the
 * module, which is why it may not capture anything of the component instance; it learns what it
 * needs from its context. A callback that reads `request`, `state`, `services` or `platform`, or
 * a `#server/` import, is server-backed: a client build keeps only its id, and the router asks
 * the server for its value. Sources made inside a callback (`$fetch`, `$read`, a server function)
 * are settled where they are made, so what it returns or caches is data, not a handle.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, pathOf } from '../../core/syntax';
import { CompileError, type Explanation } from '../../core/diagnostics';
import type { Module } from '../../core/resolve';
import type { FunctionNode } from '../../core/resolve/functions';
import { componentName } from './collect';

const SERVER_FIELDS = new Set(['request', 'state', 'services', 'platform']);

/** One `$routed(...)` call. */
export interface RoutedPreparation {
  readonly module: Module;
  readonly id: string;
  readonly component: FunctionNode;
  readonly call: Extract<Node, { type: 'CallExpression' }>;
  readonly callback: FunctionNode;
  /** Reads a server-only field or import: a client build omits its body. */
  readonly server: boolean;
  /** `$fetch`, `$read` and server function calls inside it, which are settled where made. */
  readonly sources: readonly Extract<Node, { type: 'CallExpression' }>[];
  /** `#server/` imports only its callback reads, which a client build drops. */
  readonly serverImports: ReadonlySet<Node>;
}

/** Every `$routed` call of a module, checked. */
export function collectPreparations(module: Module, components: ReadonlySet<FunctionNode>): RoutedPreparation[] {
  const preparations: RoutedPreparation[] = [];
  const counters = new Map<FunctionNode, number>();
  const fail = (explanation: Explanation, node: Node) => CompileError.at(explanation, pathOf(module), module.source, node.start);
  const example = {
    before: 'function Story() {\n  const load = () => $routed(({ params }) => getStory(params.id));',
    after: 'function Story() {\n  const story = $routed(({ params }) => getStory(params.id));',
  };

  for (const call of findAll(module.program, 'CallExpression')) {
    if (!isRoutedCall(module, call)) continue;

    const component = nearestFunction(module, call);
    if (component === null || !components.has(component)) {
      throw fail({
        what: component === null ? '`$routed` is called at the top of the module' : '`$routed` is called inside a function that isn\'t a component',
        why: 'It prepares data for the route that shows its component, before the page appears, so the router has to know which component it belongs to.',
        fix: 'Call it directly in the component\'s body, and keep the result in a constant.',
        example,
        code: 'AW-R013',
      }, call);
    }
    if (!isConstInitializer(module, call)) {
      throw fail({
        what: '`$routed(…)` isn\'t the whole value of a `const`',
        why: 'The compiler replaces the call with a read of the value the router prepared, which it keeps in that constant.',
        fix: 'Declare it as `const name = $routed(…)` in the component\'s body.',
        example,
        code: 'AW-R013',
      }, call);
    }
    const callback = call.arguments[0];
    if (call.arguments.length !== 1 || callback === undefined
      || !(is.ArrowFunctionExpression(callback) || is.FunctionExpression(callback))) {
      throw fail({
        what: call.arguments.length === 1 ? '`$routed` is given a function by name, not written inline' : `\`$routed\` is called with ${call.arguments.length} arguments`,
        why: 'The compiler moves the preparation out of the component, and onto the server when it reads server data, so it needs the function itself, written in the call.',
        fix: 'Pass one arrow function written in the call; it may call your own helpers.',
        example: { before: 'const story = $routed(loadStory);', after: 'const story = $routed(({ params }) => loadStory(params.id));' },
        code: 'AW-R013',
      }, callback ?? call);
    }
    if (callback.generator) {
      throw fail({
        what: 'The `$routed` preparation is a generator function (`function*`)',
        why: 'The router waits for one value before showing the page, and a generator gives a series of them.',
        fix: 'Use an ordinary or `async` function that returns the value.',
        example: { before: '$routed(function* ({ params }) { … })', after: '$routed(async ({ params }) => { … })' },
        code: 'AW-R013',
      }, callback);
    }

    const fields = contextFields(callback, fail);
    checkCaptures(module, component, callback, fail);
    const serverImports = serverImportsRead(module, callback);
    const index = counters.get(component) ?? 0;
    counters.set(component, index + 1);

    preparations.push({
      module,
      id: `${module.path}#routed:${componentName(module, component)}:${index}`,
      component,
      call,
      callback,
      server: serverImports.size > 0 || fields.some((field) => SERVER_FIELDS.has(field)),
      sources: sourceCalls(module, callback, fail),
      serverImports,
    });
  }

  return preparations;
}

/** `$routed(…)`, written without an import (it is ambient) or imported from the router. */
function isRoutedCall(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  if (!is.Identifier(call.callee) || call.callee.name !== '$routed') return false;
  const binding = module.referenceOf(call.callee)?.binding ?? null;
  if (binding === null) return true;
  const imported = module.imports.find((entry) => entry.local === binding);
  return imported?.specifier === '@auwla/router' && imported.name === '$routed';
}

function nearestFunction(module: Module, node: Node): FunctionNode | null {
  let first = true;
  for (const ancestor of module.ancestors(node)) {
    if (first) {
      first = false;
      continue;
    }
    if (is.Function(ancestor)) return ancestor as FunctionNode;
  }
  return null;
}

/** `const page = $routed(…)`, through type assertions. */
function isConstInitializer(module: Module, call: Node): boolean {
  let current: Node = call;
  let parent = module.parentOf(current);
  while (parent !== null && (is.TSAsExpression(parent) || is.TSNonNullExpression(parent) || is.TSSatisfiesExpression(parent)
    || is.ParenthesizedExpression(parent))) {
    current = parent;
    parent = module.parentOf(current);
  }
  if (parent === null || !is.VariableDeclarator(parent) || parent.init !== current || !is.Identifier(parent.id)) return false;
  const declaration = module.parentOf(parent);
  return declaration !== null && is.VariableDeclaration(declaration) && declaration.kind === 'const';
}

/** The context fields the callback destructures, which must all be visible. */
function contextFields(callback: FunctionNode, fail: (explanation: Explanation, node: Node) => CompileError): string[] {
  if (callback.params.length === 0) return [];
  const param = callback.params[0]!;
  // Which fields it reads decides where it runs: one that reads `request`, `state`, `services`
  // or `platform` runs on the server.
  const why = 'Which context fields the preparation reads decides where it runs: one that reads `request`, `state`, `services` '
    + 'or `platform` runs on the server, so the compiler has to see every field it takes.';
  if (callback.params.length !== 1 || !is.ObjectPattern(param)) {
    throw fail({
      what: callback.params.length === 1 ? 'The `$routed` preparation takes its context without destructuring it' : 'The `$routed` preparation has more than one parameter',
      why,
      fix: 'Take one parameter, destructuring the fields you use.',
      example: { before: '$routed((context) => getStory(context.params.id))', after: '$routed(({ params }) => getStory(params.id))' },
      code: 'AW-R014',
    }, callback);
  }
  const fields: string[] = [];
  for (const property of param.properties) {
    if (is.RestElement(property)) {
      throw fail({
        what: 'The `$routed` preparation collects its context fields with `...`',
        why,
        fix: 'Name each field you use.',
        example: { before: '$routed(({ params, ...rest }) => …)', after: '$routed(({ params, query }) => …)' },
        code: 'AW-R014',
      }, property);
    }
    const key = !property.computed && is.Identifier(property.key) ? property.key.name
      : is.Literal(property.key) && typeof property.key.value === 'string' ? property.key.value
      : null;
    if (key === null) {
      throw fail({
        what: 'The `$routed` preparation takes a context field whose name is worked out while the app runs (`[…]`)',
        why,
        fix: 'Write the field name out.',
        example: { before: '$routed(({ [field]: value }) => …)', after: '$routed(({ params }) => …)' },
        code: 'AW-R014',
      }, property);
    }
    fields.push(key);
  }
  return [...new Set(fields)];
}

/** The callback moves to the module's top, so it cannot read a binding of the instance. */
function checkCaptures(module: Module, component: FunctionNode, callback: FunctionNode, fail: (explanation: Explanation, node: Node) => CompileError): void {
  for (const identifier of findAll(module.program, 'Identifier')) {
    if (identifier.start < callback.start || identifier.end > callback.end) continue;
    const binding = module.referenceOf(identifier)?.binding ?? null;
    const declared = binding?.declarations[0];
    if (binding === null || declared === undefined) continue;
    const inComponent = declared.start >= component.start && declared.end <= component.end;
    const inCallback = declared.start >= callback.start && declared.end <= callback.end;
    if (inComponent && !inCallback) {
      throw fail({
        what: `The \`$routed\` preparation reads \`${identifier.name}\`, which is declared in the component`,
        why: 'The router runs the preparation before the component exists, while the page is being prepared, so nothing the component declares has a value yet.',
        fix: 'Read what the preparation needs from its context (`params`, `query`) or from imports, and use the component\'s own values after it has the result.',
        example: {
          before: `const ${identifier.name} = …;\nconst story = $routed(() => getStory(${identifier.name}));`,
          after: 'const story = $routed(({ params }) => getStory(params.id));',
        },
        code: 'AW-R015',
      }, identifier);
    }
  }
}

/** Whether an import specifier is strictly server-only (`#server/*` or `@auwla/server`). */
export function isServerOnlyImport(specifier: string): boolean {
  return specifier.startsWith('#server/') || specifier === '@auwla/server' || specifier.startsWith('@auwla/server/');
}

/** The server-only import specifiers (`#server/*`, `@auwla/server`) the callback reads. */
function serverImportsRead(module: Module, callback: FunctionNode): Set<Node> {
  const read = new Set<Node>();
  for (const identifier of findAll(module.program, 'Identifier')) {
    if (identifier.start < callback.start || identifier.end > callback.end) continue;
    const declared = module.referenceOf(identifier)?.binding?.declarations[0];
    const specifier = declared === undefined ? null : module.parentOf(declared);
    const declaration = specifier === null ? null : module.parentOf(specifier);
    if (declaration !== null && is.ImportDeclaration(declaration) && isServerOnlyImport(String(declaration.source.value))) {
      read.add(specifier!);
    }
  }
  return read;
}

/**
 * Calls inside the callback that make a source: `$fetch`, `$read`, and functions from
 * `#server-functions`. Each is settled where it is made, which needs an async function.
 */
function sourceCalls(
  module: Module,
  callback: FunctionNode,
  fail: (explanation: Explanation, node: Node) => CompileError,
): Extract<Node, { type: 'CallExpression' }>[] {
  const found: Extract<Node, { type: 'CallExpression' }>[] = [];
  for (const call of findAll(module.program, 'CallExpression')) {
    if (call.start < callback.start || call.end > callback.end || !is.Identifier(call.callee)) continue;
    if (!makesSource(module, call.callee)) continue;
    const owner = nearestFunction(module, call);
    if (owner !== callback && !(owner as FunctionNode | null)?.async) {
      throw fail({
        what: `\`${call.callee.name}(…)\` is called in a function inside the \`$routed\` preparation that isn't \`async\``,
        why: 'The router waits for the data to arrive before showing the page, and the compiler waits for it where the call is made, which needs an `async` function there.',
        fix: 'Make the function around the call `async`.',
        example: { before: 'ids.map((id) => getStory(id))', after: 'ids.map(async (id) => getStory(id))' },
        code: 'AW-R016',
      }, call);
    }
    found.push(call);
  }
  return found;
}

function makesSource(module: Module, callee: Extract<Node, { type: 'Identifier' }>): boolean {
  const binding = module.referenceOf(callee)?.binding ?? null;
  if (binding === null) return callee.name === '$fetch' || callee.name === '$read';
  const imported = module.imports.find((entry) => entry.local === binding);
  if (imported === undefined) return false;
  return (imported.specifier === '@auwla/data' && (imported.name === '$fetch' || imported.name === '$read'))
    || imported.specifier === '#server-functions'
    || imported.specifier.startsWith('#server-functions/');
}

/**
 * Server functions (`docs/12-server-functions.md`, `wiki/compiler/server.md`): what a module under
 * `server/functions/` exports, and the client facade that calls it over HTTP.
 *
 * Each export is `define.function({ get|post|put|patch|delete: async (context, ...args) => … })`.
 * The analysis reads the endpoint, its HTTP method and its transported parameters from the
 * module's syntax alone; the facade is what client code imports from `#server-functions`, the same
 * names calling `$fetch` instead of running the body. Ported from the old compiler's
 * `server-functions.ts` (deleted 2026-11-18; last at `d6e678b`).
 */
import { parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { CompileError, syntaxMistake, type Explanation } from '../core/diagnostics';
import { languageExtensions, moduleText, type SourceLanguage } from '../core/parse/languages';

export type ServerFunctionMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'WEBSOCKET';

export type ServerFunctionQueryKind = 'string' | 'number' | 'boolean' | 'string[]' | 'number[]' | 'boolean[]';

export interface ServerFunctionParameter {
  readonly name: string;
  readonly optional: boolean;
  /** Present only for GET query decoding; mutation bodies keep JSON types. */
  readonly queryKind?: ServerFunctionQueryKind;
}

export interface ServerFunctionDefinition {
  readonly exported: string;
  readonly local: string;
  readonly method: ServerFunctionMethod;
  readonly path: string;
  /** With `input`, the one transported value is the schema's. */
  readonly schemaInput: boolean;
  readonly live?: true;
  readonly generator?: true;
  /** The handler returns markup: a server-owned region (`docs/server-components-design.md`). */
  readonly page?: true;
  readonly parameters: readonly ServerFunctionParameter[];
}

export interface ServerFunctionModule {
  readonly moduleId: string;
  readonly moduleName: string;
  readonly middlewareExport: boolean;
  readonly functions: readonly ServerFunctionDefinition[];
}

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'websocket']);

/**
 * The endpoint name of a module: its path inside the functions folder, without the extension,
 * each segment URL-encoded. `''` for the folder itself, `_middleware` for a middleware file.
 * `extensions` are the source languages' (`.auwla`), removed like `.ts`.
 */
export function serverFunctionModuleName(moduleId: string, functionsRoot = 'server/functions', extensions: readonly string[] = []): string {
  const clean = moduleId.replaceAll('\\', '/').split(/[?#]/, 1)[0]!;
  const root = functionsRoot.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  const marker = `/${root}/`;
  const rooted = `/${clean.replace(/^\.\//, '').replace(/^\/+/, '')}`;
  const index = rooted.lastIndexOf(marker);
  if (index === -1) {
    throw new CompileError({
      what: `'${moduleId}' is treated as a server function module, but it isn't inside '${root}/'`,
      why: 'Each server function\'s URL is made from its module\'s path inside the functions folder, so a module outside it has no URL.',
      fix: `Move the module into '${root}/', or set the functions folder option to the folder that holds it.`,
      code: 'AW-S009',
    }, moduleId);
  }
  const inside = rooted.slice(index + marker.length);
  const language = extensions.find((extension) => inside.endsWith(extension));
  const relative = language !== undefined ? inside.slice(0, -language.length) : inside.replace(/\.(?:[cm]?[jt]sx?|tsrx)$/i, '');
  if (relative === '' || relative === '_middleware') return relative;
  return relative.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

/**
 * What a server function module exports. Any other export is an error: it would reach the client.
 * A module a source language owns (`languages`) is read as the TSX it becomes, and its errors are
 * located in the authored text.
 */
export function analyzeServerFunctions(
  moduleId: string,
  authored: string,
  functionsRoot = 'server/functions',
  languages?: readonly SourceLanguage[],
): ServerFunctionModule {
  const { text: source, lang, origin } = moduleText(moduleId, authored, languages);
  const { program, diagnostics } = parse(source, { lang, sourceType: 'module' });
  const at = (explanation: Explanation, offset: number, end = offset + 1) => {
    const start = origin.original(offset);
    return CompileError.at(explanation, moduleId, authored, start, origin.original(end) - start);
  };
  const syntax = diagnostics.find((diagnostic) => diagnostic.severity === 'error');
  if (syntax !== undefined) {
    throw at(syntaxMistake('TypeScript', syntax.message, syntax.help), syntax.start, syntax.end);
  }

  const fail = (explanation: Explanation, node: Node): never => {
    throw at(explanation, node.start, node.end);
  };
  const moduleName = serverFunctionModuleName(moduleId, functionsRoot, languageExtensions(languages));
  const bindings = definedFunctions(program.body as Node[], fail);
  const functions: ServerFunctionDefinition[] = [];
  let middlewareExport = false;

  for (const exported of exportedLocals(program.body as Node[], fail)) {
    if (exported.exported === 'middleware') {
      middlewareExport = true;
      continue;
    }
    const binding = bindings.get(exported.local);
    if (binding === undefined) {
      fail({
        what: `This server function module exports \`${exported.exported}\`, which isn't made by \`define.function()\``,
        why: 'Browser code imports this module\'s exports as calls to the server, so each export has to be a server function; '
          + 'anything else would be sent to the browser as it is, or not work there.',
        fix: `Make \`${exported.exported}\` a server function, or move it to a module outside the functions folder and import it from there.`,
        example: {
          before: `export async function ${exported.exported}(id: string) { … }`,
          after: `export const ${exported.exported} = define.function({\n  async get(context, id: string) { … },\n});`,
        },
        code: 'AW-S003',
      }, exported.at);
    }
    if (binding!.method !== 'WEBSOCKET' && !binding!.handler.async) {
      const verb = binding!.method.toLowerCase();
      fail({
        what: `The \`${verb}\` handler of \`${exported.exported}\` isn't \`async\``,
        why: 'The browser waits for a server function\'s answer over the network, so the handler is written as an `async` function the server can wait on too.',
        fix: `Mark the handler \`async\`.`,
        example: { before: `${verb}(context) { … }`, after: `async ${verb}(context) { … }` },
        code: 'AW-S003',
      }, binding!.handlerField);
    }
    if (moduleName === '') {
      fail({
        what: `\`${exported.exported}\` is in the index module at the root of the functions folder`,
        why: 'Each server function\'s URL is made from its module\'s path inside the folder, and the root module has no name to put in it.',
        fix: 'Move it to a named module, such as `orders.ts` in the functions folder.',
        code: 'AW-S003',
      }, exported.at);
    }
    const { handler, method, schemaInput, live } = binding!;
    const page = containsJsx(handler);
    if (method === 'WEBSOCKET' && page) {
      fail({
        what: `The \`websocket\` handler of \`${exported.exported}\` returns markup`,
        why: 'A websocket handler returns the session that answers each message, not a page.',
        fix: 'Return the session object, and render markup from a `get` server function with `page()`.',
        code: 'AW-S011',
      }, handler);
    }
    if (page && handler.generator) {
      fail({
        what: `The handler of \`${exported.exported}\` is a generator (\`function*\`) that returns markup`,
        why: '`page()` renders one page and sends it, so it can\'t follow a series of results.',
        fix: 'Use an ordinary `async` handler that returns `page(…)`. For updates while someone reads it, make it a live GET.',
        code: 'AW-S010',
      }, handler);
    }
    functions.push({
      exported: exported.exported,
      local: binding!.local,
      method,
      path: `/_fn/${moduleName}/${encodeURIComponent(exported.exported)}`,
      schemaInput,
      ...(live ? { live: true as const } : {}),
      ...(handler.generator ? { generator: true as const } : {}),
      ...(page ? { page: true as const } : {}),
      parameters: parametersOf(handler, method, schemaInput, fail),
    });
  }

  return {
    moduleId,
    moduleName,
    middlewareExport,
    functions: functions.sort((left, right) => left.path.localeCompare(right.path)),
  };
}

// ---------------------------------------------------------------------------
// Definitions

type Handler = Extract<Node, { type: 'FunctionExpression' | 'ArrowFunctionExpression' }>;
type Fail = (explanation: Explanation, node: Node) => never;

interface DefinedFunction {
  readonly local: string;
  readonly method: ServerFunctionMethod;
  readonly schemaInput: boolean;
  readonly live: boolean;
  readonly handler: Handler;
  /** The handler's field in the definition, to point a message at it. */
  readonly handlerField: Node;
}

/** `const name = define.function({ … })` at the top of the module, by local name. */
function definedFunctions(body: readonly Node[], fail: Fail): Map<string, DefinedFunction> {
  const functions = new Map<string, DefinedFunction>();
  for (const statement of body) {
    const declaration = is.ExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (!is.VariableDeclaration(declaration)) continue;
    for (const item of declaration.declarations) {
      if (!is.Identifier(item.id) || item.init == null) continue;
      const defined = definedFunction(item.id.name, item.init, fail);
      if (defined !== null) functions.set(item.id.name, defined);
    }
  }
  return functions;
}

function definedFunction(local: string, init: Node, fail: Fail): DefinedFunction | null {
  const call = unwrapType(init);
  if (!is.CallExpression(call)) return null;
  const callee = unwrapType(call.callee);
  if (!is.MemberExpression(callee) || callee.computed || propertyName(callee.property) !== 'function') return null;
  const why = 'The compiler reads each server function\'s definition when the app is built, to give it a URL and an HTTP method, '
    + 'so the definition has to be one object written in the call.';
  const example = { before: 'define.function(definition)', after: 'define.function({\n  async get(context, id: string) { … },\n})' };
  if (call.arguments.length !== 1 || is.SpreadElement(call.arguments[0])) {
    fail({
      what: `\`define.function()\` for \`${local}\` is called with ${call.arguments.length === 1 ? 'a spread' : `${call.arguments.length} arguments`}`,
      why, fix: 'Pass one object, written in the call.', example, code: 'AW-S011',
    }, call.arguments[1] ?? call.arguments[0] ?? call);
  }
  const definition = unwrapType(call.arguments[0]!);
  if (!is.ObjectExpression(definition)) {
    fail({
      what: `\`define.function()\` for \`${local}\` is given its definition by name, not written in the call`,
      why, fix: 'Write the object in the call.', example, code: 'AW-S011',
    }, definition);
  }

  // Each field is kept to point a message at it.
  type Field = Extract<Node, { type: 'Property' }>;
  let method: ServerFunctionMethod | null = null;
  let handler: Handler | null = null;
  let handlerField: Field | null = null;
  let liveField: Field | null = null;
  let updatesField: Field | null = null;
  let refreshField: Field | null = null;
  let schemaInput = false;
  let live = false;
  let updates = false;
  let refresh = false;
  let untypedKeyBeforeHandler: Extract<Node, { type: 'Property' }> | null = null;
  let untypedResultBeforeHandler: Extract<Node, { type: 'Property' }> | null = null;
  for (const property of (definition as Extract<Node, { type: 'ObjectExpression' }>).properties) {
    if (!is.Property(property) || property.computed) {
      fail({
        what: `The definition of \`${local}\` has a ${is.Property(property) ? 'field whose name is worked out while the app runs (`[…]`)' : 'spread (`...`)'}`,
        why, fix: 'Write each field out: one handler (`get`, `post`, `put`, `patch`, `delete` or `websocket`), and any of `input`, `middleware`, `live`, `updates` and `refresh`.',
        example: { before: 'define.function({ ...shared, async get() { … } })', after: 'define.function({ middleware: shared.middleware, async get() { … } })' },
        code: 'AW-S011',
      }, property);
    }
    const field = property as Extract<Node, { type: 'Property' }>;
    const name = propertyName(field.key);
    if (name === 'input') {
      schemaInput = true;
      continue;
    }
    if (name === 'middleware') continue;
    if (name === 'refresh') {
      refresh = true;
      refreshField = field;
      if (method === null && takesUntypedResult(field.value)) untypedResultBeforeHandler = field;
      continue;
    }
    if (name === 'live' || name === 'updates') {
      if (name === 'live') {
        live = true;
        liveField = field;
      } else {
        updates = true;
        updatesField = field;
      }
      if (method === null && untypedKeyBeforeHandler === null && takesUntypedArguments(field.value)) {
        untypedKeyBeforeHandler = field;
      }
      continue;
    }
    if (name === null || !METHODS.has(name)) {
      fail({
        what: `The definition of \`${local}\` has a field \`${name ?? '?'}\`, which \`define.function()\` doesn't know`,
        why: 'A definition holds one handler named after its HTTP method, and the options `input`, `middleware`, `live`, `updates` and `refresh`; '
          + 'any other field would be ignored.',
        fix: name !== null && METHODS.has(name.toLowerCase())
          ? `Write the method in lowercase: \`${name.toLowerCase()}\`.`
          : 'Remove it, or rename it to one of those. Helpers the handler uses go outside the definition.',
        code: 'AW-S011',
      }, field);
    }
    if (method !== null) {
      fail({
        what: `The definition of \`${local}\` has a second handler, \`${name}\`, after \`${method.toLowerCase()}\``,
        why: 'Each server function answers one HTTP method at its URL, so it has exactly one handler.',
        fix: 'Split it into one server function per method.',
        example: {
          before: `export const ${local} = define.function({ async get() { … }, async post() { … } });`,
          after: `export const ${local} = define.function({ async get() { … } });\nexport const save${local[0]!.toUpperCase()}${local.slice(1)} = define.function({ async post() { … } });`,
        },
        code: 'AW-S011',
      }, field);
    }
    method = name!.toUpperCase() as ServerFunctionMethod;
    const value = unwrapType(field.value);
    if (!is.FunctionExpression(value) && !is.ArrowFunctionExpression(value)) {
      fail({
        what: `The \`${name}\` handler of \`${local}\` is given by name, not written in the definition`,
        why: 'The compiler reads the handler\'s parameters when the app is built, to decide how its arguments travel in the request.',
        fix: 'Write the handler in the definition; it may call your function.',
        example: { before: `${name}: handle${local[0]!.toUpperCase()}${local.slice(1)},`, after: `async ${name}(context, id: string) { return handle(context, id); },` },
        code: 'AW-S011',
      }, field);
    }
    handler = value as Handler;
    handlerField = field;
  }
  if (method === null || handler === null || handlerField === null) {
    return fail({
      what: `The definition of \`${local}\` has no handler`,
      why: 'A server function needs a handler named after the HTTP method it answers.',
      fix: 'Add one handler: `get` to read, `post`, `put`, `patch` or `delete` to change, or `websocket` for a connection.',
      example: { before: `define.function({ input: schema })`, after: 'define.function({ input: schema, async post(context, input) { … } })' },
      code: 'AW-S011',
    }, definition);
  }
  // An `input` schema gives the arguments their types wherever it is written.
  if (untypedKeyBeforeHandler !== null && !schemaInput && typedLate(handler)) {
    const key = propertyName(untypedKeyBeforeHandler.key);
    const verb = method.toLowerCase();
    fail({
      what: `\`${key}\` is written before \`${verb}\` in the definition of \`${local}\``,
      why: `TypeScript types the definition from top to bottom, so a \`${key}\` written first can't see the argument types \`${verb}\` declares, and gets them as \`unknown\`.`,
      fix: `Move \`${key}\` after \`${verb}\`.`,
      example: { before: `${key}: (context, id) => …,\nasync ${verb}(context, id: string) { … },`, after: `async ${verb}(context, id: string) { … },\n${key}: (context, id) => …,` },
      code: 'AW-S014',
    }, untypedKeyBeforeHandler);
  }
  // A refresh callback reads the handler's result, which no `input` schema provides.
  if (untypedResultBeforeHandler !== null && typedLate(handler)) {
    const verb = method.toLowerCase();
    fail({
      what: `\`refresh\` is written before \`${verb}\` in the definition of \`${local}\``,
      why: `TypeScript types the definition from top to bottom, so a \`refresh\` written first can't see the result \`${verb}\` returns, and gets it as \`unknown\`.`,
      fix: `Move \`refresh\` after \`${verb}\`.`,
      code: 'AW-S014',
    }, untypedResultBeforeHandler);
  }
  if (method === 'WEBSOCKET') {
    if (!live || updates || handler.generator) {
      fail({
        what: !live
          ? `The \`websocket\` server function \`${local}\` has no \`live\` key`
          : updates ? `The \`websocket\` server function \`${local}\` has \`updates\`` : `The \`websocket\` handler of \`${local}\` is a generator`,
        why: 'A websocket connects each person to a room, and its `live` key names the room; it sends messages itself, so it has no `updates` and isn\'t a generator.',
        fix: !live ? 'Add `live` with the room\'s key.' : updates ? 'Remove `updates`; send to the room from the handler.' : 'Use an ordinary function that returns the session.',
        example: { before: 'define.function({ websocket(context, room: string) { … } })', after: 'define.function({\n  live: (context, room) => [`room:${room}`],\n  websocket(context, room: string) { … },\n})' },
        code: 'AW-S011',
      }, (live ? updatesField : null) ?? handlerField);
    }
  } else if ((live && (method !== 'GET' || updates || handler.generator)) || (updates && method === 'GET')) {
    const reason = live && method !== 'GET'
      ? { what: `\`${local}\` has \`live\` on a ${method} handler`, fix: 'Use `live` on a `get` that reads the data, and `updates` on this one to name the live keys it changes.' }
      : live && updates
        ? { what: `\`${local}\` has both \`live\` and \`updates\``, fix: 'Keep `live` on this read, and move `updates` to the server function that changes the data.' }
        : live
          ? { what: `\`${local}\` has \`live\` on a generator handler`, fix: 'Use an ordinary `async get` that returns the current data; `live` sends it again when it changes.' }
          : { what: `\`${local}\` has \`updates\` on a GET handler`, fix: 'Use `live` on this read, and `updates` on the `post`, `put`, `patch` or `delete` that changes the data.' };
    fail({
      what: reason.what,
      why: '`live` marks a read that is sent again when its data changes, and `updates` marks a change, naming the live keys it changes; a read can\'t change data, and a change has nothing to keep sending.',
      fix: reason.fix,
      code: 'AW-S011',
    }, (live && method !== 'GET' ? liveField : live && updates ? updatesField : live ? handlerField : updatesField) ?? handlerField);
  }
  if (refresh && (!live || method === 'WEBSOCKET')) {
    fail({
      what: `\`${local}\` has \`refresh\` without being a live GET`,
      why: '`refresh` keeps a live read fresh while someone reads it, so it only means something next to `live` on a `get`.',
      fix: method === 'GET' ? 'Add `live` to this `get`, or remove `refresh`.' : 'Remove `refresh`.',
      code: 'AW-S011',
    }, refreshField ?? handlerField);
  }
  return { local, method, schemaInput, live, handler, handlerField };
}

/**
 * Whether an inline `live`/`updates` callback leaves a handler argument without a type. Its
 * context needs none: only the arguments take their types from the handler.
 */
function takesUntypedArguments(value: Node): boolean {
  const callback = unwrapType(value);
  if (!is.FunctionExpression(callback) && !is.ArrowFunctionExpression(callback)) return false;
  return callback.params.slice(1).some(untyped);
}

/** Whether an inline `refresh` callback leaves the result it receives without a type. */
function takesUntypedResult(value: Node): boolean {
  const callback = unwrapType(value);
  if (!is.FunctionExpression(callback) && !is.ArrowFunctionExpression(callback)) return false;
  const parameter = callback.params[0];
  return parameter !== undefined && untyped(parameter);
}

/**
 * Whether TypeScript has to wait to type this handler: it has a parameter with no type, which
 * in practice is its context. A handler like `async get() {}` is typed first, wherever it sits,
 * so a key or a refresh written before it still sees its types.
 */
function typedLate(handler: Handler): boolean {
  return handler.params.some(untyped);
}

function untyped(parameter: Node): boolean {
  const target = is.AssignmentPattern(parameter) ? parameter.left : parameter;
  return !('typeAnnotation' in target) || target.typeAnnotation == null;
}

/** Each runtime export: its exported name, its local name, and where it is written. */
function exportedLocals(body: readonly Node[], fail: Fail): Array<{ exported: string; local: string; at: Node }> {
  const exports: Array<{ exported: string; local: string; at: Node }> = [];
  for (const statement of body) {
    if (is.ExportDefaultDeclaration(statement)) {
      fail({
        what: 'This server function module has a default export',
        why: 'Each server function\'s URL ends in its exported name, and a default export has none.',
        fix: 'Export each server function by name.',
        example: { before: 'export default define.function({ … });', after: 'export const getOrders = define.function({ … });' },
        code: 'AW-S003',
      }, statement);
    }
    const reexport = {
      what: 'This server function module re-exports from another module',
      why: 'A server function\'s URL and middleware come from the module that defines it, so it is exported from there; '
        + 're-exporting would give it a second URL the compiler can\'t see.',
      fix: 'Import the function where it is needed from \'#server-functions\', which exposes every module\'s functions.',
      code: 'AW-S003',
    };
    if (is.ExportAllDeclaration(statement)) fail(reexport, statement);
    if (!is.ExportNamedDeclaration(statement) || statement.exportKind === 'type') continue;
    if (statement.source != null) fail(reexport, statement);
    const declaration = statement.declaration;
    if (is.FunctionDeclaration(declaration) && declaration.id != null) {
      exports.push({ exported: declaration.id.name, local: declaration.id.name, at: declaration.id });
    } else if (is.VariableDeclaration(declaration)) {
      for (const item of declaration.declarations) {
        if (is.Identifier(item.id)) exports.push({ exported: item.id.name, local: item.id.name, at: item.id });
      }
    }
    for (const specifier of statement.specifiers) {
      if (!is.ExportSpecifier(specifier) || specifier.exportKind === 'type') continue;
      const exported = is.Identifier(specifier.exported) ? specifier.exported.name : String(specifier.exported.value);
      const local = is.Identifier(specifier.local) ? specifier.local.name : String(specifier.local.value);
      exports.push({ exported, local, at: specifier });
    }
  }
  return exports;
}

// ---------------------------------------------------------------------------
// Parameters: the HTTP contract. A GET's go in the query, so each needs one scalar type.

function parametersOf(handler: Handler, method: ServerFunctionMethod, schemaInput: boolean, fail: Fail): ServerFunctionParameter[] {
  const verb = method.toLowerCase();
  if (schemaInput && handler.params.length > 2) {
    fail({
      what: `The \`${verb}\` handler takes more than one argument after its context, and the definition has an \`input\` schema`,
      why: 'With `input`, the caller sends one value, which the schema checks, so the handler receives the context and that value.',
      fix: 'Take the context and one input; put several values in the schema as fields of an object.',
      example: { before: `async ${verb}(context, name, email) { … }`, after: `async ${verb}(context, { name, email }) { … }` },
      code: 'AW-S013',
    }, handler);
  }
  if (schemaInput) return [{ name: 'input', optional: false }];

  return handler.params.slice(1).map((written) => {
    const defaulted = is.AssignmentPattern(written);
    const parameter = defaulted ? written.left : written;
    if (!is.Identifier(parameter)) {
      fail({
        what: `A parameter of the \`${verb}\` handler is destructured`,
        why: 'Each argument travels in the request under its parameter\'s name, so every parameter after the context needs a name.',
        fix: 'Name the parameter, and destructure it inside the handler, or describe its fields with an `input` schema.',
        example: { before: `async ${verb}(context, { id, title }) { … }`, after: `async ${verb}(context, draft: Draft) {\n  const { id, title } = draft;` },
        code: 'AW-S013',
      }, written);
    }
    const name = (parameter as Extract<Node, { type: 'Identifier' }>).name;
    const optional = defaulted || (parameter as { optional?: boolean }).optional === true;
    if (method !== 'GET') return { name, optional };

    const annotation = typeOf(parameter);
    const queryKind = annotation === null
      ? (defaulted ? defaultKind(written.right) : null) ?? 'string'
      : queryKindOf(annotation);
    if (queryKind === null) {
      fail({
        what: `The \`get\` parameter \`${name}\` has a type that isn't a string, number or boolean`,
        why: 'A GET request carries its arguments in the URL, which holds only text, so each one has to be a string, a number or a boolean the server can read back.',
        fix: 'Pass simple values, or use `post` to send objects and arrays in the request body.',
        example: { before: `async get(context, ${name}: Filter) { … }`, after: `async post(context, ${name}: Filter) { … }` },
        code: 'AW-S013',
      }, parameter);
    }
    return { name, optional, queryKind: queryKind! };
  });
}

function typeOf(parameter: Node): Node | null {
  const annotation = (parameter as { typeAnnotation?: Node | null }).typeAnnotation;
  if (annotation == null) return null;
  return is.TSTypeAnnotation(annotation) ? annotation.typeAnnotation : annotation;
}

function scalarKind(type: Node): 'string' | 'number' | 'boolean' | null {
  if (is.TSStringKeyword(type)) return 'string';
  if (is.TSNumberKeyword(type)) return 'number';
  if (is.TSBooleanKeyword(type)) return 'boolean';
  if (!is.TSLiteralType(type)) return null;
  const value = (type.literal as { value?: unknown }).value;
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return null;
}

function queryKindOf(type: Node): ServerFunctionQueryKind | null {
  const scalar = scalarKind(type);
  if (scalar !== null) return scalar;
  if (is.TSArrayType(type)) {
    const item = scalarKind(type.elementType);
    return item === null ? null : `${item}[]`;
  }
  if (is.TSUnionType(type)) {
    const kinds = new Set<ServerFunctionQueryKind>();
    for (const member of type.types) {
      if (is.TSUndefinedKeyword(member) || is.TSNullKeyword(member)) continue;
      const kind = queryKindOf(member);
      if (kind === null) return null;
      kinds.add(kind);
    }
    return kinds.size === 1 ? [...kinds][0]! : null;
  }
  return null;
}

function defaultKind(value: Node): ServerFunctionQueryKind | null {
  if (!is.Literal(value)) return null;
  if (typeof value.value === 'string') return 'string';
  if (typeof value.value === 'number') return 'number';
  if (typeof value.value === 'boolean') return 'boolean';
  return null;
}

// ---------------------------------------------------------------------------
// Helpers

function propertyName(node: Node): string | null {
  if (is.Identifier(node)) return node.name;
  if (is.Literal(node) && typeof node.value === 'string') return node.value;
  return null;
}

/** `x as T`, `x satisfies T`, `x!` and `(x)` are `x`. */
function unwrapType(node: Node): Node {
  let current = node;
  while (is.TSAsExpression(current) || is.TSSatisfiesExpression(current) || is.TSNonNullExpression(current)
    || is.ParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function containsJsx(node: Node): boolean {
  let found = false;
  const visit = (value: unknown): void => {
    if (found || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const type = (value as { type?: unknown }).type;
    if (type === 'JSXElement' || type === 'JSXFragment') {
      found = true;
      return;
    }
    for (const key of Object.keys(value)) visit((value as Record<string, unknown>)[key]);
  };
  visit(node);
  return found;
}

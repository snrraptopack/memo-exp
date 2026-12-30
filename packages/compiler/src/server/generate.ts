/**
 * What the analysis of server functions generates (`wiki/compiler/server.md`): the client facade
 * each module becomes in a client build, and the typed declarations of `#server-functions`.
 * The text matches the old compiler's generators, which the tests compare against.
 */
import { CompileError, compilerBug } from '../core/diagnostics';
import type { ServerFunctionDefinition, ServerFunctionModule } from './functions';

/** A function an HTML form can submit to: its schema reads the fields, or it takes none. */
export function acceptsNativeForm(fn: ServerFunctionDefinition): boolean {
  return fn.method === 'POST' && !fn.generator && !fn.page && (fn.schemaInput || fn.parameters.length === 0);
}

/**
 * The facade of one module: each function calls its endpoint with `$fetch` (or a streaming or
 * page source), passing its parameters in the query for a GET and in a JSON body otherwise.
 *
 * With `checkArguments` (a development build), each function first checks that JSON can carry its
 * arguments (`checkServerFunctionArguments`): a file passed as an ordinary argument arrived as `{}`
 * without a word. A production build's facades are unchanged, so they cost nothing.
 */
export function serverFunctionClient(
  module: ServerFunctionModule,
  dataModule = '@auwla/data',
  options: { readonly checkArguments?: boolean; readonly base?: string; readonly side?: 'client' | 'server' } = {},
): string {
  const server = options.side === 'server';
  const lines = [`import { $fetch as __aw_fetch } from ${JSON.stringify(dataModule)};`];
  // Served below a path (FINALIZE P6): the browser calls the endpoints below it too
  // (`@auwla/data` `server-base.ts`). Without one, the facade is what it was.
  const base = serverBasePath(options.base);
  if (base !== null) {
    lines.push(
      `import { setServerBasePath as __aw_base } from ${JSON.stringify(`${dataModule}/internal`)};`,
      `__aw_base(${JSON.stringify(base)});`,
    );
  }
  const checkArguments = options.checkArguments === true && module.functions.some((fn) => fn.parameters.length > 0);
  if (checkArguments) {
    lines.push(`import { checkServerFunctionArguments as __aw_args } from ${JSON.stringify(`${dataModule}/internal`)};`);
  }
  if (module.functions.some((fn) => fn.method !== 'GET' && fn.method !== 'WEBSOCKET' && fn.parameters.length > 0)) {
    lines.push(`import { serverFunctionCallRequest as __aw_request } from ${JSON.stringify(`${dataModule}/internal`)};`);
  }
  if (module.functions.some(acceptsNativeForm)) {
    lines.push(`import { serverFormAction as __aw_form } from ${JSON.stringify(`${dataModule}/internal`)};`);
  }
  if (module.functions.some((fn) => fn.method === 'WEBSOCKET')) {
    const socket = server ? 'createServerSocketConnection' : 'createSocketConnection';
    lines.push(`import { ${socket} as __aw_socket } from ${JSON.stringify(`${dataModule}/internal`)};`);
  }
  if (module.functions.some((fn) => fn.method !== 'WEBSOCKET' && (fn.live || fn.generator))) {
    const stream = server ? 'createServerStreamingSource' : 'createStreamingSource';
    lines.push(`import { ${stream} as __aw_stream } from ${JSON.stringify(`${dataModule}/internal`)};`);
  }
  if (module.functions.some((fn) => fn.page)) {
    const page = server ? 'createServerPageSource' : 'createPageSource';
    lines.push(
      `import { ${page} as __aw_page } from ${JSON.stringify(`${dataModule}/internal`)};`,
      `import { loadPageBinding as __aw_pageBinding } from 'virtual:auwla/page-bindings';`,
    );
  }
  for (const fn of module.functions) lines.push(clientFunction(fn, checkArguments, server));
  return `${lines.join('\n')}\n`;
}

/** `/app` for a `base` of `/app/`; null for `/`, `./` or a URL, which only place assets. */
function serverBasePath(base: string | undefined): string | null {
  if (base === undefined || !base.startsWith('/')) return null;
  const trimmed = base.replace(/\/+$/, '');
  return trimmed === '' ? null : trimmed;
}

function clientFunction(fn: ServerFunctionDefinition, checkArguments: boolean, server = false): string {
  const parameters = fn.parameters.map((parameter) => parameter.name).join(', ');
  const none = fn.parameters.length === 0;
  const path = JSON.stringify(fn.path);
  const method = JSON.stringify(fn.method);
  // The statement each body starts with in development. Mutations carry `File`/`Blob` via
  // multipart `FormData` automatically; GET and WebSocket URLs cannot carry files.
  const allowFiles = fn.method !== 'GET' && fn.method !== 'WEBSOCKET';
  const check = checkArguments && !none
    ? `__aw_args(${path}, { ${parameters} }${allowFiles ? ', true' : ''}); `
    : '';

  if (fn.method === 'WEBSOCKET') {
    if (server) {
      return `export function ${fn.exported}(${parameters}) { return __aw_socket(); }`;
    }
    const query = fn.schemaInput
      ? `{ input: JSON.stringify(${parameters}) }`
      : `{ args: JSON.stringify({ ${parameters} }) }`;
    return `export function ${fn.exported}(${parameters}) { ${check}return __aw_socket(${path}, ${query}); }`;
  }

  const mutationOptions = none
    ? `{ method: ${method} }`
    : fn.schemaInput
      ? `__aw_request(${method}, ${parameters}, true)`
      : `__aw_request(${method}, { ${parameters} })`;

  if (fn.page) {
    // `analyzeServerFunctions` refuses a generator returning markup, where it can say where.
    if (fn.generator) throw new CompileError(compilerBug(`the page generator ${fn.exported} passed analysis`), fn.path);
    const options = fn.method === 'GET'
      ? none ? '{}' : fn.schemaInput ? `{query:{input:JSON.stringify(${parameters})}}` : `{query:{${parameters}}}`
      : mutationOptions;
    return `export function ${fn.exported}(${parameters}) { ${check}return __aw_page(${path}, ${options}, ${fn.live ? '"live"' : 'undefined'}, __aw_pageBinding); }`;
  }

  if (fn.live || fn.generator) {
    const options = fn.method === 'GET'
      ? none ? '{}' : fn.schemaInput ? `{ query: { input: JSON.stringify(${parameters}) } }` : `{ query: { ${parameters} } }`
      : mutationOptions;
    return `export function ${fn.exported}(${parameters}) { ${check}return __aw_stream(${path}, ${options}, ${JSON.stringify(fn.live ? 'live' : 'generator')}); }`;
  }

  if (fn.method === 'GET') {
    const options = none ? '' : fn.schemaInput ? `, { query: { input: JSON.stringify(${parameters}) } }` : `, { query: { ${parameters} } }`;
    return `export function ${fn.exported}(${parameters}) { ${check}return __aw_fetch(${path}${options}); }`;
  }
  const request = `__aw_fetch(${path}, ${mutationOptions})`;
  // Pure, so a build still drops the functions a page never uses.
  return acceptsNativeForm(fn)
    ? `export const ${fn.exported} = /* @__PURE__ */ __aw_form((${parameters}) => ${check === '' ? request : `{ ${check}return ${request}; }`}, ${path}, __aw_fetch);`
    : `export function ${fn.exported}(${parameters}) { ${check}return ${request}; }`;
}

/**
 * The declarations of the flat `#server-functions` barrel. Each signature refers to the real
 * implementation through a type-only import, so it never pulls server code into a client build:
 * a GET returns the `$fetch` value, a mutation a promise. Names must be unique across modules.
 */
export function serverFunctionDeclarations(
  modules: readonly ServerFunctionModule[],
  resolveImplementation: (moduleId: string) => string,
  dataModule = '@auwla/data',
): string {
  const lines = [
    '// Generated by @auwla/compiler — client facade declarations for the application server functions.',
    `import type { ResolvedValue } from ${JSON.stringify(dataModule)};`,
    `import type { ErrorResponse, Jsonified, JsonResponse, ServerFunctionArguments, ServerFunctionResult } from '@auwla/server';`,
    // What the browser receives: JSON of the value, so a `Date` is a string there (`Jsonified`).
    'type __awClientValue<T> = T extends ErrorResponse ? never : T extends JsonResponse<infer U> ? Jsonified<U> : T extends Response ? unknown : Jsonified<T>;',
  ];
  const owners = new Map<string, string>();
  const statements: string[] = [];
  let aliases = 0;

  if (modules.some(module => module.functions.some(acceptsNativeForm))) {
    lines.push(
      `import type { NativeFormAction } from '@auwla/runtime';`,
      `import type { ServerFunctionErrors } from ${JSON.stringify(dataModule)};`,
      // The bodies a function can pass to `error()`, as JSON brings them: `form.errors[i].data`.
      'type __awErrorData<T> = T extends ErrorResponse<infer E> ? Jsonified<E> : never;',
    );
  }

  if (modules.some((module) => module.functions.some((fn) => fn.method === 'WEBSOCKET'))) {
    lines.push(
      `import type { SocketConnection } from ${JSON.stringify(dataModule)};`,
      `import type { ServerSocketInput, ServerSocketEvent, ServerSocketResult, ServerSocketInitial } from '@auwla/server';`,
    );
  }

  for (const module of modules) {
    if (module.functions.length === 0) continue;
    const alias = `__aw_impl_${aliases++}`;
    lines.push(`import type * as ${alias} from ${JSON.stringify(resolveImplementation(module.moduleId))};`);
    for (const fn of module.functions) {
      const owner = owners.get(fn.exported);
      if (owner !== undefined) {
        throw new CompileError({
          what: `Two server functions are named \`${fn.exported}\`: in '${owner}' and in '${module.moduleId}'`,
          why: 'Browser code importing from the flat \'#server-functions\' barrel would clash between two functions with the same name.',
          fix: 'Import each module from \'#server-functions/<path>\' (for example \'#server-functions/notes\'), or rename one of them.',
          code: 'AW-S012',
        }, module.moduleId);
      }
      owners.set(fn.exported, module.moduleId);
      const target = `${alias}.${fn.exported}`;
      if (fn.method === 'WEBSOCKET') {
        const session = `ServerFunctionResult<typeof ${target}>`;
        statements.push(`export declare function ${fn.exported}(...args: ServerFunctionArguments<typeof ${target}>): SocketConnection<ServerSocketInput<${session}>, ServerSocketEvent<${session}>, ServerSocketResult<${session}>, ServerSocketInitial<${session}>>;`);
        continue;
      }
      const result = `__awClientValue<Awaited<ServerFunctionResult<typeof ${target}>>>`;
      const returned = fn.method === 'GET' ? `ResolvedValue<${result}>` : `Promise<${result}>`;
      const signature = `(...args: ServerFunctionArguments<typeof ${target}>)`;
      const errors = `ServerFunctionErrors<__awErrorData<Awaited<ServerFunctionResult<typeof ${target}>>>>`;
      statements.push(acceptsNativeForm(fn)
        ? `export declare const ${fn.exported}: NativeFormAction & (${signature} => ${returned}) & ${errors};`
        : `export declare function ${fn.exported}${signature}: ${returned};`);
    }
  }
  return `${[...lines, ...statements].join('\n')}\n`;
}

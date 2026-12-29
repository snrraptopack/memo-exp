/**
 * Server function analysis and generation: the contract the server package routes by and clients
 * call (`wiki/compiler/server.md`). Until the old compiler was deleted (2026-11-17) each module was
 * compared with its analysis; these expectations are what both agreed on then.
 */
import { describe, expect, it } from 'bun:test';
import { analyzeServerFunctions, serverFunctionModuleName } from './functions';
import { serverFunctionClient, serverFunctionDeclarations } from './generate';

const MODULES: Record<string, string> = {
  'server/functions/users.ts': `
    import { define } from '../define';
    export const getUser = define.function({
      async get({ state, services }, id: string, page: number = 1, active?: boolean, tags: string[] = [], role?: 'admin' | 'user' | undefined) {
        return services.users.find(id, page, active, tags, role);
      },
    });
    export const createUser = define.function({
      middleware: [requireAdmin],
      async post({ services }, name: string, email: string) { return services.users.create(name, email); },
    });
    export const removeUser = define.function({
      input: removeUserInput,
      async delete({ services }, input) { return services.users.remove(input.id); },
    });
    export const middleware = [audit];
  `,
  'server/functions/stories/feed.ts': `
    export const getStories = define.function({ async get() { return loadStories(); } });
    export const watchStories = define.function({ live: true, async get(_context, topic = 'news') { return stories(topic); } });
    export const streamLog = define.function({ async *get(_context, since: number) { yield since; } });
    export const putStory = define.function({ updates: [getStories], async put(_context, story) { return story; } });
    export const searchSchema = define.function({ input: search, async get(_context, query) { return query; } });
  `,
  'server/functions/panel.tsx': `
    export const panel = define.function({ async get(_context, id: string) { return <section>{id}</section>; } });
    export const savePanel = define.function({ async post(_context, text) { return <p>{text}</p>; } });
  `,
  'server/functions/accounts.ts': `
    export const signUp = define.function({ input: signUpInput, async post(_context, input) { return createAccount(input); } });
  `,
  'server/functions/_middleware.ts': 'export const middleware = [logRequests];',
};

const analyzed = (moduleId: string) => analyzeServerFunctions(moduleId, MODULES[moduleId]!);

describe('server functions', () => {
  it('give each function its method, endpoint and parameters, with query types for a GET', () => {
    const users = analyzed('server/functions/users.ts');
    expect(users.moduleName).toBe('users');
    expect(users.middlewareExport).toBe(true);
    expect(users.functions).toEqual([
      { exported: 'createUser', local: 'createUser', method: 'POST', path: '/_fn/users/createUser', schemaInput: false,
        parameters: [{ name: 'name', optional: false }, { name: 'email', optional: false }] },
      { exported: 'getUser', local: 'getUser', method: 'GET', path: '/_fn/users/getUser', schemaInput: false,
        parameters: [
          { name: 'id', optional: false, queryKind: 'string' },
          { name: 'page', optional: true, queryKind: 'number' },
          { name: 'active', optional: true, queryKind: 'boolean' },
          { name: 'tags', optional: true, queryKind: 'string[]' },
          { name: 'role', optional: true, queryKind: 'string' },
        ] },
      { exported: 'removeUser', local: 'removeUser', method: 'DELETE', path: '/_fn/users/removeUser', schemaInput: true,
        parameters: [{ name: 'input', optional: false }] },
    ]);
  });

  it('mark live, generator and schema functions, below a nested folder\'s endpoint', () => {
    const feed = analyzed('server/functions/stories/feed.ts');
    expect(feed.moduleName).toBe('stories/feed');
    const byName = Object.fromEntries(feed.functions.map((fn) => [fn.exported, fn]));
    expect(byName.getStories).toMatchObject({ method: 'GET', path: '/_fn/stories/feed/getStories', parameters: [] });
    expect(byName.watchStories).toMatchObject({ live: true, parameters: [{ name: 'topic', optional: true, queryKind: 'string' }] });
    expect(byName.streamLog).toMatchObject({ generator: true, parameters: [{ name: 'since', optional: false, queryKind: 'number' }] });
    expect(byName.putStory).toMatchObject({ method: 'PUT', parameters: [{ name: 'story', optional: false }] });
    expect(byName.searchSchema).toMatchObject({ method: 'GET', schemaInput: true });
  });

  it('read a function made with a guard as one made with `define`', () => {
    const source = (maker: string) => `
      export const getOrders = ${maker}.function({ live: () => ['orders'], async get({ state }, page: number) { return state.orders(page); } });
    `;
    const made = analyzeServerFunctions('server/functions/orders.ts', source('member'));
    expect(made.functions).toEqual(analyzeServerFunctions('server/functions/orders.ts', source('define')).functions);
    expect(made.functions).toMatchObject([{ exported: 'getOrders', method: 'GET', live: true, parameters: [{ name: 'page', queryKind: 'number' }] }]);
  });

  it('mark a function returning markup as a page, and a middleware module as having none', () => {
    expect(analyzed('server/functions/panel.tsx').functions.map((fn) => [fn.exported, fn.page])).toEqual([['panel', true], ['savePanel', true]]);
    expect(analyzed('server/functions/_middleware.ts')).toMatchObject({ moduleName: '_middleware', middlewareExport: true, functions: [] });
  });

  it('generate facades that call each endpoint: a GET by its query, a body otherwise, a stream for live and generators', () => {
    expect(serverFunctionClient(analyzed('server/functions/users.ts'))).toBe([
      'import { $fetch as __aw_fetch } from "@auwla/data";',
      'import { serverFunctionCallRequest as __aw_request } from "@auwla/data/internal";',
      'export function createUser(name, email) { return __aw_fetch("/_fn/users/createUser", __aw_request("POST", { name, email })); }',
      'export function getUser(id, page, active, tags, role) { return __aw_fetch("/_fn/users/getUser", { query: { id, page, active, tags, role } }); }',
      'export function removeUser(input) { return __aw_fetch("/_fn/users/removeUser", __aw_request("DELETE", input, true)); }',
      '',
    ].join('\n'));
    const feed = serverFunctionClient(analyzed('server/functions/stories/feed.ts'));
    expect(feed).toContain('import { createStreamingSource as __aw_stream } from "@auwla/data/internal";');
    expect(feed).toContain('export function searchSchema(input) { return __aw_fetch("/_fn/stories/feed/searchSchema", { query: { input: JSON.stringify(input) } }); }');
    expect(feed).toContain('export function streamLog(since) { return __aw_stream("/_fn/stories/feed/streamLog", { query: { since } }, "generator"); }');
    expect(feed).toContain('export function watchStories(topic) { return __aw_stream("/_fn/stories/feed/watchStories", { query: { topic } }, "live"); }');
  });

  it("check in development that JSON can carry each call's arguments, and only in development", () => {
    // Mutations allow File/Blob (sent as multipart FormData); GET/WebSocket URLs refuse files.
    const checked = serverFunctionClient(analyzed('server/functions/users.ts'), undefined, { checkArguments: true });
    expect(checked).toContain('import { checkServerFunctionArguments as __aw_args } from "@auwla/data/internal";');
    expect(checked).toContain('export function createUser(name, email) { __aw_args("/_fn/users/createUser", { name, email }, true); return __aw_fetch(');
    expect(checked).toContain('export function removeUser(input) { __aw_args("/_fn/users/removeUser", { input }, true); return __aw_fetch(');
    const stream = serverFunctionClient(analyzed('server/functions/stories/feed.ts'), undefined, { checkArguments: true });
    expect(stream).toContain('export function getStories() { return __aw_fetch(');
    expect(stream).toContain('export function streamLog(since) { __aw_args("/_fn/stories/feed/streamLog", { since }); return __aw_stream(');
    // A production build's facade is the same as before.
    expect(serverFunctionClient(analyzed('server/functions/users.ts'))).not.toContain('__aw_args');
  });

  // FINALIZE P6: served below a path, the browser calls the endpoints below it too.
  it('set the base in the browser for an application served below a path, and only then', () => {
    const plain = serverFunctionClient(analyzed('server/functions/users.ts'));
    const below = serverFunctionClient(analyzed('server/functions/users.ts'), undefined, { base: '/app/' });
    expect(below).toBe([
      'import { $fetch as __aw_fetch } from "@auwla/data";',
      'import { setServerBasePath as __aw_base } from "@auwla/data/internal";',
      '__aw_base("/app");',
      ...plain.split('\n').slice(1),
    ].join('\n'));
    // The paths stay the functions' names.
    expect(below).toContain('__aw_fetch("/_fn/users/createUser"');
    for (const base of ['/', './', 'https://cdn.test/app/']) {
      expect(serverFunctionClient(analyzed('server/functions/users.ts'), undefined, { base })).toBe(plain);
    }
  });

  it('declare the barrel: a GET returns a resolved value, any other method a promise', () => {
    const declarations = serverFunctionDeclarations([analyzed('server/functions/users.ts')], (moduleId) => `../${moduleId.replace(/\.tsx?$/, '.js')}`);
    expect(declarations).toContain('import type * as __aw_impl_0 from "../server/functions/users.js";');
    expect(declarations).toContain('export declare function getUser(...args: ServerFunctionArguments<typeof __aw_impl_0.getUser>): ResolvedValue<__awClientValue<Awaited<ServerFunctionResult<typeof __aw_impl_0.getUser>>>>;');
    expect(declarations).toContain('export declare function createUser(...args: ServerFunctionArguments<typeof __aw_impl_0.createUser>): Promise<__awClientValue<Awaited<ServerFunctionResult<typeof __aw_impl_0.createUser>>>>;');
    // The browser gets JSON of the value: a `Date` there is a string (`Jsonified`, server tests).
    expect(declarations).toContain('T extends JsonResponse<infer U> ? Jsonified<U> : T extends Response ? unknown : Jsonified<T>;');
  });

  // FINALIZE N2: a form gets the bodies the function passes to `error()`, typed
  // (`packages/server/tests/form-errors.types.ts` checks what these types give).
  it('declare the error bodies of a function a form can submit to', () => {
    const declarations = serverFunctionDeclarations([analyzed('server/functions/accounts.ts')], (moduleId) => `../${moduleId.replace(/\.tsx?$/, '.js')}`);
    expect(declarations).toContain('import type { ServerFunctionErrors } from "@auwla/data";');
    expect(declarations).toContain('type __awErrorData<T> = T extends ErrorResponse<infer E> ? Jsonified<E> : never;');
    expect(declarations).toContain('export declare const signUp: NativeFormAction & ((...args: ServerFunctionArguments<typeof __aw_impl_0.signUp>) => Promise<__awClientValue<Awaited<ServerFunctionResult<typeof __aw_impl_0.signUp>>>>) & ServerFunctionErrors<__awErrorData<Awaited<ServerFunctionResult<typeof __aw_impl_0.signUp>>>>;');
    // A module with no such function declares none of it.
    expect(serverFunctionDeclarations([analyzed('server/functions/users.ts')], (moduleId) => moduleId)).not.toContain('ServerFunctionErrors');
  });

  it('name modules by their path in the functions folder', () => {
    expect(serverFunctionModuleName('./server/functions/a b/c.ts')).toBe('a%20b/c');
    expect(serverFunctionModuleName('server/functions/_middleware.ts')).toBe('_middleware');
    expect(serverFunctionModuleName('./backend/functions/x.ts', 'backend/functions')).toBe('x');
    expect(() => serverFunctionModuleName('./src/x.ts')).toThrow("auwla: './src/x.ts' is treated as a server function module, but it isn't inside 'server/functions/' (./src/x.ts)");
  });

  const ERRORS: Array<[string, string, string]> = [
    ['export const helper = 1;', "This server function module exports `helper`, which isn't made by `define.function()` (server/functions/bad.ts:1:14)", 'AW-S003'],
    ['export default define.function({ async get() {} });', 'This server function module has a default export (server/functions/bad.ts:1:1)', 'AW-S003'],
    ["export { a } from './a';", 'This server function module re-exports from another module (server/functions/bad.ts:1:1)', 'AW-S003'],
    ['export const a = define.function({ get() { return 1; } });', "The `get` handler of `a` isn't `async` (server/functions/bad.ts:1:36)", 'AW-S003'],
    ['export const a = define.function({ async get() {}, async post() {} });', 'The definition of `a` has a second handler, `post`, after `get` (server/functions/bad.ts:1:52)', 'AW-S011'],
    ['export const a = define.function({ async fetch() {} });', "The definition of `a` has a field `fetch`, which `define.function()` doesn't know (server/functions/bad.ts:1:36)", 'AW-S011'],
    ['export const a = define.function({ ...base });', 'The definition of `a` has a spread (`...`) (server/functions/bad.ts:1:36)', 'AW-S011'],
    ['export const a = define.function(options);', '`define.function()` for `a` is given its definition by name, not written in the call (server/functions/bad.ts:1:34)', 'AW-S011'],
    ['export const a = define.function({ async get() {} }, 2);', '`define.function()` for `a` is called with 2 arguments (server/functions/bad.ts:1:54)', 'AW-S011'],
    ['export const a = define.function({ get: handler });', 'The `get` handler of `a` is given by name, not written in the definition (server/functions/bad.ts:1:36)', 'AW-S011'],
    ['export const a = define.function({ async get(_c, { id }) {} });', 'A parameter of the `get` handler is destructured (server/functions/bad.ts:1:50)', 'AW-S013'],
    ['export const a = define.function({ async get(_c, ids: { id: string }) {} });', "The `get` parameter `ids` has a type that isn't a string, number or boolean (server/functions/bad.ts:1:50)", 'AW-S013'],
    ['export const a = define.function({ input: s, async get(_c, a, b) {} });', 'The `get` handler takes more than one argument after its context, and the definition has an `input` schema (server/functions/bad.ts:1:55)', 'AW-S013'],
    ['export const a = define.function({ live: true, async post() {} });', '`a` has `live` on a POST handler (server/functions/bad.ts:1:36)', 'AW-S011'],
    ["export const a = define.function({ live: () => ['a'], async get() {}, updates: () => ['b'] });", '`a` has both `live` and `updates` (server/functions/bad.ts:1:71)', 'AW-S011'],
    ['export const a = define.function({ async websocket() {} });', 'The `websocket` server function `a` has no `live` key (server/functions/bad.ts:1:36)', 'AW-S011'],
    ["export const a = define.function({ async get() {}, refresh: '30s' });", '`a` has `refresh` without being a live GET (server/functions/bad.ts:1:52)', 'AW-S011'],
    ["export const a = define.function({ async websocket() {}, live: () => ['a'], refresh: '30s' });", '`a` has `refresh` without being a live GET (server/functions/bad.ts:1:77)', 'AW-S011'],
    ["export const a = define.function({ live: () => ['a'], refresh: (last) => '5s', async get(_c) {} });",
      '`refresh` is written before `get` in the definition of `a` (server/functions/bad.ts:1:55)', 'AW-S014'],
    ["export const a = define.function({ input: s, live: (c, input) => ['a'], refresh: (last) => '5s', async get(_c, input) {} });",
      '`refresh` is written before `get` in the definition of `a` (server/functions/bad.ts:1:73)', 'AW-S014'],
    ["export const a = define.function({ live: (c, id) => ['a', id], async get(_c, id: string) {} });",
      '`live` is written before `get` in the definition of `a` (server/functions/bad.ts:1:36)', 'AW-S014'],
    ["export const a = define.function({ updates: (c, id) => ['a', id], async post(_c, id: string) {} });",
      '`updates` is written before `post` in the definition of `a` (server/functions/bad.ts:1:36)', 'AW-S014'],
  ];
  for (const [source, what, code] of ERRORS) {
    it(`report: ${what}`, () => {
      let message = '';
      try {
        analyzeServerFunctions('server/functions/bad.ts', source);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toStartWith(`auwla: ${what}\n`);
      expect(message).toContain('\nWhy: ');
      expect(message).toContain('\nFix: ');
      expect(message).toEndWith(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
    });
  }

  it('report a mistake with the line quoted and a before and after', () => {
    expect(() => analyzeServerFunctions('server/functions/bad.ts', 'export const a = define.function({ get() { return 1; } });')).toThrow([
      "auwla: The `get` handler of `a` isn't `async` (server/functions/bad.ts:1:36)",
      '',
      '  1 | export const a = define.function({ get() { return 1; } });',
      '    |                                    ^^^^^^^^^^^^^^^^^^^',
      '',
      "Why: The browser waits for a server function's answer over the network, so the handler is written as an `async` function the server can wait on too.",
      'Fix: Mark the handler `async`.',
      '  Not like this: get(context) { … }',
      '  Like this:     async get(context) { … }',
      '',
      '[AW-S003] docs-next/reference/errors.md#aw-s003',
    ].join('\n'));
  });

  // TypeScript types these correctly in any order (packages/server/tests/define.types.ts).
  it('accept live and updates before the handler when their arguments already have types', () => {
    for (const source of [
      "export const a = define.function({ live: context => ['a', context.state.user], async get(_c, id: string) {} });",
      "export const a = define.function({ live: (c, id: string) => ['a', id], async get(_c, id: string) {} });",
      "export const a = define.function({ input: s, live: (c, input) => ['a', input.id], async get(_c, input) {} });",
      "export const a = define.function({ live: keyOf, async get(_c, id: string) {} });",
      "export const a = define.function({ async get(_c, id: string) {}, live: (c, id) => ['a', id] });",
      "export const a = define.function({ async get() {}, live: () => ['a'], refresh: '30s' });",
      "export const a = define.function({ async get() {}, live: () => ['a'], refresh: (last) => last.done ? false : '5s' });",
      "export const a = define.function({ refresh: () => '5s', live: () => ['a'], async get() {} });",
      "export const a = define.function({ refresh: '30s', live: () => ['a'], async get() {} });",
      // A handler with no untyped parameter is typed first, wherever it sits.
      "export const a = define.function({ live: () => ['a'], refresh: (last) => '5s', async get() {} });",
      "export const a = define.function({ live: (c, id) => ['a', id], async get(c: Context, id: string) {} });",
    ]) {
      expect(() => analyzeServerFunctions('server/functions/good.ts', source)).not.toThrow();
    }
  });

  it('report a name two modules export, as the barrel is flat', () => {
    const one = analyzeServerFunctions('server/functions/one.ts', 'export const same = define.function({ async get() {} });');
    const two = analyzeServerFunctions('server/functions/two.ts', 'export const same = define.function({ async get() {} });');
    expect(() => serverFunctionDeclarations([one, two], (id) => id)).toThrow("auwla: Two server functions are named `same`: in 'server/functions/one.ts' and in 'server/functions/two.ts' (server/functions/two.ts)");
  });
});

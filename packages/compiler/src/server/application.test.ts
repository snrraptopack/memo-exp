import { describe, expect, it } from 'bun:test';
import type { SourceLanguage } from '../core/parse/languages';
import type { ProjectHost } from '../project/host';
import { createApplication, declarationFiles, GENERATED } from './application';

it('leaves the devtools to the app: a development build adds no import of them', async () => {
  // They were appended to the development client entry; an app now imports `@auwla/devtools` and
  // calls `startDevtools()` itself, where it chooses (the user, 2026-12-07).
  const host = memoryHost({
    './main.ts': 'import { mount } from "@auwla/runtime";\nimport { App } from "./App";\nmount("root", App);',
    './App.tsx': 'export function App() {\n  let count = 0;\n  return <button onClick={() => count++}>{count}</button>;\n}\n',
    './server.ts': 'console.log("server");',
  });
  const development = await createApplication({ client: './main.ts', server: { entry: './server.ts' }, host, hot: true }).build();
  if (!development.client.ok) throw new Error('The fixture should compile');
  expect(development.client.output['./main.ts']).not.toContain('devtools');
});

/** A host over an editable set of files, which lists folders too. */
function memoryHost(files: Record<string, string>): ProjectHost {
  return {
    readFile: (path) => files[path],
    list: (folder) => Object.keys(files).filter((path) => path.startsWith(`${folder}/`)).sort(),
  };
}

const FILES: Record<string, string> = {
  './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
  './src/App.tsx': `
import { getUser, saveUser } from '#server-functions';
export function App() {
  const user = getUser('1');
  return <main><p>{user.name}</p><button onClick={() => saveUser('Lin')}>save</button></main>;
}
`,
  './server.ts': `
import { createDefine, serve } from '@auwla/server';
import { App } from './src/App';
import { database } from '#server/database';
const app = serve({ define: createDefine(), services: { database } });
app.ssr(App);
export default app;
`,
  './server/database.ts': 'export const database = { users: new Map() };',
  './server/services.ts': `export const mailer = define.service('mailer', () => ({}));`,
  './server/functions/_middleware.ts': 'export const middleware = [];',
  './server/functions/users.ts': `
export const getUser = define.function({ async get({ services }, id: string) { return services.database.users.get(id); } });
export const saveUser = define.function({ async post({ services }, name) { return { name }; } });
`,
};

/** The server, and the folder it says is server-only. */
const SERVER = { entry: './server.ts', folder: './server' };

describe('applications', () => {
  it('treat no folder as server-only until told which one is', async () => {
    const build = await createApplication({ client: './src/main.ts', server: { entry: './server.ts' }, host: memoryHost(FILES) }).build();
    // No functions are looked for, so `#server-functions` has nothing; `#server/` names nothing.
    expect(build.functions).toEqual([]);
    expect(!build.server?.ok && build.server?.error.message).toContain("auwla: '#server/database' is imported, but the app has no server folder");
  });

  it('read server functions from another folder when told to', async () => {
    const files = Object.fromEntries(Object.entries(FILES).map(([path, text]) => [path.replace('./server/functions/', './api/'), text]));
    const build = await createApplication({
      client: './src/main.ts', server: { ...SERVER, functions: './api' }, host: memoryHost(files),
    }).build();
    expect(build.functions.map((module) => module.moduleName)).toEqual(['users']);
    expect(build.server?.ok && build.server.output['./.auwla/server-functions.server.ts']).toContain('"/_fn/users/getUser"');
  });

  it('build the client with facades, never the server code', async () => {
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(FILES) }).build();
    expect(build.client.ok).toBe(true);
    if (!build.client.ok) return;

    const modules = [...build.client.modules].sort();
    expect(modules).toContain(GENERATED.barrel);
    expect(modules).toContain('./.auwla/functions/users.ts');
    expect(modules.some((path) => path.startsWith('./server'))).toBe(false);
    expect(build.client.output['./.auwla/functions/users.ts']).toContain('"/_fn/users/getUser"');
    expect(build.client.output['./.auwla/functions/users.ts']).not.toContain('services.database');
    // Only a dev server's build (`hot`) checks that JSON can carry each call's arguments.
    expect(build.client.output['./.auwla/functions/users.ts']).not.toContain('checkServerFunctionArguments');
    const development = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(FILES), hot: true }).build();
    expect(development.client.ok && development.client.output['./.auwla/functions/users.ts']).toContain('checkServerFunctionArguments');
    // With a server, the client adopts its markup.
    expect(build.client.output['./src/main.ts']).toContain('@auwla/runtime/hydrate');
  });

  it('import each server function from its own facade, so a page loads only the facades it names', async () => {
    // Through the barrel, a bundler counts every facade as imported by every page that imports
    // one function, and puts them all in one shared chunk.
    const files = {
      ...FILES,
      './src/App.tsx': `
import { getUser, getPost as post, saveUser } from '#server-functions';
export function App() {
  const user = getUser('1');
  return <main><p>{user.name} {post('2').title}</p><button onClick={() => saveUser('Lin')}>save</button></main>;
}
`,
      './server/functions/posts.ts': `export const getPost = define.function({ async get({}, id: string) { return { title: id }; } });`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    for (const side of [build.client, build.server]) {
      expect(side?.ok).toBe(true);
      if (!side?.ok) continue;
      const app = side.output['./src/App.tsx']!;
      expect(app).toContain('import { getUser, saveUser } from "../.auwla/functions/users.ts";');
      expect(app).toContain('import { getPost as post } from "../.auwla/functions/posts.ts";');
      expect(app).not.toContain('server-functions');
    }

    // Each page of a route module imports from its facade too: the copies are printed apart.
    const routed = await createApplication({
      client: './src/main.ts', server: SERVER, host: memoryHost({
        ...files,
        './src/App.tsx': `
import { Board, Editor } from './Pages';
export function App() { return <main><Board route="/board" /><Editor route="/edit" /></main>; }
`,
        './src/Pages.tsx': `
import { getUser, getPost } from '#server-functions';
export function Board() { return <p>{getUser('1').name}</p>; }
export function Editor() { return <p>{getPost('2').title}</p>; }
`,
      }),
    }).build();
    expect(routed.client.ok).toBe(true);
    if (routed.client.ok) {
      expect(routed.client.output['./src/Pages.aw-Board.tsx']).toContain('import { getUser } from "../.auwla/functions/users.ts";');
      expect(routed.client.output['./src/Pages.aw-Editor.tsx']).toContain('import { getPost } from "../.auwla/functions/posts.ts";');
    }

    // A namespace names every function, so it keeps the barrel.
    files['./src/App.tsx'] = `
import * as functions from '#server-functions';
export function App() {
  return <main><p>{functions.getUser('1').name}</p></main>;
}
`;
    const namespace = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(namespace.client.ok && namespace.client.output['./src/App.tsx']).toContain('import * as functions from "../.auwla/server-functions.ts";');
  });

  it("compile a component without data the same way in the browser and in the server's program", async () => {
    // The server entry's `@auwla/server` becomes a generated module, and its `app.ssr(App)`
    // once counted as unknown code running a component that waits. Every call anywhere could then
    // wait, so the server compiled `Badge` with readiness and the browser without: the server's
    // HTML did not fit the browser's template, and hydration mounted the page again.
    const files: Record<string, string> = {
      './src/main.ts': FILES['./src/main.ts']!,
      './src/App.tsx': `import { $fetch } from '@auwla/data';
import { Badge } from './Badge';
export function App() { const user = $fetch('/api/user'); return <main><h1>{user.name}</h1><Badge /></main>; }`,
      './src/Badge.tsx': `export function Badge() { let count = 0; return <button onClick={() => count++}>{'go'.toUpperCase()} {count}</button>; }`,
    };
    const servers = [
      `import { serve } from '@auwla/server';
import { App } from './src/App';
const app = serve({});
app.get('/api/user', () => ({ name: 'Ada' }));
app.ssr(App);
export default app;`,
      // A backend from a package, outside the program.
      `import { serve } from '@auwla/server';
import { Hono } from 'hono';
import { App } from './src/App';
const api = new Hono();
api.get('/api/user', (context) => context.json({ name: 'Ada' }));
const app = serve({});
app.ssr(App);
export default { fetch: (request) => api.fetch(request) };`,
    ];
    for (const server of servers) {
      const build = await createApplication({
        client: './src/main.ts', server: { entry: './server.ts' }, host: memoryHost({ ...files, './server.ts': server }),
      }).build();
      expect(build.client.ok && build.server?.ok).toBe(true);
      if (!build.client.ok || !build.server?.ok) return;

      expect(build.client.output['./src/Badge.tsx']).not.toContain('@auwla/data');
      expect(build.server.output['./src/Badge.tsx']).not.toContain('@auwla/data');
    }
  });

  it('build the server with its routes, handlers and the delivery it is given', async () => {
    const application = createApplication({ client: './src/main.ts', server: { ...SERVER, delivery: './delivery.ts' }, host: memoryHost(FILES) });
    const build = await application.build();
    expect(build.server?.ok).toBe(true);
    if (build.server?.ok !== true) return;

    const modules = [...build.server.modules].sort();
    expect(modules).toEqual(expect.arrayContaining([
      GENERATED.server, GENERATED.registry, './server/database.ts', './server/functions/users.ts',
      './server/functions/_middleware.ts', './server/services.ts', './src/App.tsx',
    ]));
    const registry = build.server.output[GENERATED.registry]!;
    expect(registry).toContain('"/_fn/users/saveUser"');
    expect(registry).toContain('/_aw/routed');
    // Resolved imports are printed as the modules they name, so a bundler needs no aliases.
    expect(build.server.output['./server.ts']).toContain('from "./.auwla/server-application.ts"');
    expect(build.server.output['./server.ts']).toContain('from "./server/database.ts"');
    expect(build.server.output[GENERATED.server]).toContain('from "../delivery.ts"');
    // The entry's top-level code runs once and needs no reactive machinery. (The wrapper's
    // integration object, and through it the routes, keep readers: `serve()` reads it inside a
    // function, which a component could call as far as the compiler knows.)
    expect(build.server.output['./server.ts']).not.toContain('_read_');
    expect(build.declarations).toContain('export declare function getUser');
  });

  it('build a client-only application without hydration or server code', async () => {
    const files = { './src/main.ts': FILES['./src/main.ts']!, './src/App.tsx': 'export function App() { return <p>hi</p>; }' };
    const build = await createApplication({ client: './src/main.ts', host: memoryHost(files) }).build();
    expect(build.server).toBeUndefined();
    expect(build.client.ok && build.client.output['./src/main.ts']).not.toContain('hydrate');
    expect(build.declarations).toBeNull();
    expect(build.routeDeclarations).toBeNull();
  });

  // Every tool writes this text as it is (`wiki/rules.md`, rule 17), so the build makes it.
  it('give the route types of a routed client, and none from a failed one', async () => {
    const routed = {
      './src/main.ts': FILES['./src/main.ts']!,
      './src/App.tsx': 'export function App() { return <main><p route="/">Home</p><p route="/people/:name">Person</p></main>; }',
    };
    const build = await createApplication({ client: './src/main.ts', host: memoryHost(routed) }).build();
    expect(build.routeDeclarations).toContain('"/people/:name": { input: { "name": string | number | boolean | bigint }; params: { "name": string }; };');

    const broken = { ...routed, './src/App.tsx': 'export function App() { return <main>; }' };
    const failed = await createApplication({ client: './src/main.ts', host: memoryHost(broken) }).build();
    expect(failed.client.ok).toBe(false);
    // Undefined, not null: a tool keeps the route types it wrote rather than deleting them.
    expect(failed.routeDeclarations).toBeUndefined();
  });

  it('report a server-only import in client code', async () => {
    const files = { ...FILES, './src/App.tsx': `import { database } from '#server/database';\nexport function App() { return <p>{database.users.size}</p>; }` };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(!build.client.ok && build.client.error.message).toContain("auwla: Browser code imports '#server/database' (./src/App.tsx:1:26)");
  });

  it('give the types of each request from the folder\'s define module and its services', async () => {
    const without = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(FILES) }).build();
    // Nothing to register without a `define` module.
    expect(without.serverConfigDeclarations).toBeNull();

    const files = { ...FILES, './server/define.ts': `import { createDefine } from '@auwla/server';\nexport const define = createDefine<{ user: string }>();\n` };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    const types = build.serverConfigDeclarations!;
    expect(types).toContain('import type { define as __AuwlaDefinition } from "../server/define";');
    expect(types).toContain('import type { mailer as __AuwlaService0 } from "../server/services";');
    expect(types).toContain(`"mailer": import('@auwla/server').ServiceValue<typeof __AuwlaService0>;`);
    expect(types).toContain("state: import('@auwla/server').DefinitionState<typeof __AuwlaDefinition>;");
    expect(types).toContain("declare module '@auwla/server/router'");
    expect(types).toContain("declare module '@auwla/router'");
    expect(declarationFiles(build)['./.auwla/server-config.d.ts']).toBe(types);
  });

  it('report client code importing the server folder by its path, at the import', async () => {
    const direct = { ...FILES, './src/App.tsx': `import { getUser } from '../server/functions/users';\nexport function App() { return <p>{getUser('1').name}</p>; }` };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(direct) }).build();
    expect(build.client.ok).toBe(false);
    if (build.client.ok) return;
    expect(build.client.error.message).toStartWith("auwla: Browser code imports '../server/functions/users', which is in the server-only folder './server' (./src/App.tsx:1:25)");
    expect(build.client.error.path).toBe('./src/App.tsx');

    // A functions folder outside the server folder is server-only too.
    const elsewhere = Object.fromEntries(Object.entries(direct).map(([path, text]) => [path.replace('./server/functions/', './api/'), text.replace('../server/functions/users', '../api/users')]));
    const outside = await createApplication({
      client: './src/main.ts', server: { ...SERVER, functions: './api' }, host: memoryHost(elsewhere),
    }).build();
    expect(!outside.client.ok && outside.client.error.message).toContain("which is in the server-only folder './api' (./src/App.tsx:1:25)");
  });

  it('load an interactive server page component from the server folder, and nothing else of it', async () => {
    const files = {
      ...FILES,
      './src/App.tsx': `
import { getBoard, getReceipt } from '#server-functions';
export function App() { const board = getBoard(); const receipt = getReceipt(); return <main>{board}{receipt}</main>; }
`,
      './server/functions/boards.tsx': `
import { page } from '@auwla/server';
import { Board } from '../components/Board';
import { Receipt } from '../components/Receipt';
export const getBoard = define.function({ async get() { return page(<Board count={1} />); } });
export const getReceipt = define.function({ async get() { return page(<Receipt text="**done**" />); } });
`,
      './server/components/Board.tsx': `import { Counter, total } from './Counter';
export function Board({ count }) { return <section><p>{count} {total}</p><Counter /></section>; }`,
      // State another module reads moves to a companion output, which goes with its component.
      './server/components/Counter.tsx': 'export let total = 0;\nexport function Counter() { return <button onClick={() => { total++; }}>{total}</button>; }',
      // A library only the passive page uses: it never reaches the browser.
      './server/components/Receipt.tsx': `import { markdown } from '../markdown';
export function Receipt({ text }) { return <aside>{markdown(text)}</aside>; }`,
      './server/markdown.ts': `export function markdown(text) { return 'MARKDOWN_LIBRARY:' + text; }`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.client.ok, !build.client.ok ? build.client.error.message : '').toBe(true);
    if (!build.client.ok) return;
    const shipped = Object.keys(build.client.output).filter((path) => path.startsWith('./server/')).sort();
    expect(shipped).toEqual(['./server/components/Board.tsx', './server/components/Counter.aw.tsx', './server/components/Counter.tsx']);
    for (const code of Object.values(build.client.output)) expect(code).not.toContain('MARKDOWN_LIBRARY');

    // The interactive page reaching the database is refused, at the component's import.
    const leaking = { ...files, './server/components/Board.tsx': `import { database } from '../database';
import { Counter } from './Counter';
export function Board({ count }) { return <section><p>{count}{database.users.size}</p><Counter /></section>; }` };
    const refused = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(leaking) }).build();
    expect(refused.client.ok).toBe(false);
    if (refused.client.ok) return;
    expect(refused.client.error.message).toStartWith("auwla: ./server/components/Board.tsx imports '../database', which is in the server-only folder './server' (./server/components/Board.tsx:1:26)");
    expect(refused.client.error.message).toContain('Fix: Read what the page needs in the server function that renders it, and pass it to the page as props.');
    expect(refused.client.error.path).toBe('./server/components/Board.tsx');
  });

  it('keep what the handler uses on the server, and warn about a package an interactive page ships', async () => {
    const files = {
      ...FILES,
      './src/App.tsx': `
import { getPost } from '#server-functions';
export function App() { const post = getPost(); return <main>{post}</main>; }
`,
      // The handler renders the Markdown, and the interactive page gets the result.
      './server/functions/posts.tsx': `
import { page } from '@auwla/server';
import { markdown } from '../markdown';
import { Post } from '../components/Post';
export const getPost = define.function({ async get() { return page(<Post html={markdown('**hi**')} />); } });
`,
      './server/markdown.ts': `export function markdown(text) { return 'MARKDOWN_LIBRARY:' + text; }`,
      './server/components/Post.tsx': `import { format } from 'date-fns';
export function Post({ html }) { let liked = false; return <article><div innerHTML={html} /><button onClick={() => { liked = !liked; }}>{format(liked)}</button></article>; }`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.client.ok && build.server?.ok).toBe(true);
    if (!build.client.ok || build.server?.ok !== true) return;
    for (const code of Object.values(build.client.output)) expect(code).not.toContain('MARKDOWN_LIBRARY');
    expect(build.server.warnings?.map((warning) => [warning.path, warning.line, warning.column])).toEqual([['./server/components/Post.tsx', 1, 1]]);
    const warning = build.server.warnings![0]!;
    expect(warning.message).toStartWith('`date-fns` will be sent to the browser.\nWhy: ./server/components/Post.tsx is a component of an interactive server page');
    expect(warning.explanation.code).toBe('AW-W002');
    expect(warning.frame).toBe("  1 | import { format } from 'date-fns';\n    | ^");

    // A package only called while rendering leaves its result in the HTML: the page stays passive,
    // ships no code, and nothing is said.
    const passive = { ...files, './server/components/Post.tsx': `import { format } from 'date-fns';
export function Post({ html }) { return <article><div innerHTML={html} />{format(1)}</article>; }` };
    const quiet = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(passive) }).build();
    expect(quiet.client.ok && quiet.server?.ok).toBe(true);
    if (!quiet.client.ok || quiet.server?.ok !== true) return;
    expect(quiet.server.warnings).toBeUndefined();
    expect(Object.keys(quiet.client.output).filter((path) => path.startsWith('./server/'))).toEqual([]);
    for (const code of Object.values(quiet.client.output)) expect(code).not.toContain('date-fns');

    // A package's component may do anything in the browser: the page ships, and says so.
    const rendered = { ...files, './server/components/Post.tsx': `import { Chart } from 'charts';
export function Post({ html }) { return <article><div innerHTML={html} /><Chart /></article>; }` };
    const shipped = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(rendered) }).build();
    expect(shipped.server?.ok && shipped.server.warnings?.map((warning) => warning.message.split('\n')[0])).toEqual(['`charts` will be sent to the browser.']);
  });

  it('let a server-backed $routed callback read server-only code, dropped from the client', async () => {
    const files = {
      ...FILES,
      './src/App.tsx': `
import { database } from '#server/database';
function Story() {
  const story = $routed(({ params, services }) => database.users.get(params.id));
  return <p>{story}</p>;
}
export function App() { return <main><Story route="/story/:id" /></main>; }
`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.client.ok).toBe(true);
    expect(build.server?.ok).toBe(true);
    expect(build.client.ok && build.client.output['./src/App.tsx']).not.toContain('server/database');
    // On the server, `#server/database` is printed as the module it resolves to.
    expect(build.server?.ok && build.server.output['./src/App.tsx']).toContain('from "../server/database.ts"');
  });

  it('report a server function error with its module', async () => {
    const files = { ...FILES, './server/functions/bad.ts': 'export const helper = 1;' };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(!build.client.ok && build.client.error.path).toBe('./server/functions/bad.ts');
  });

  it('compile server-only code as plain code, while pages rendered on the server keep their machinery', async () => {
    // A store edited by a server function and read by another: in a component it would be state.
    const files = {
      ...FILES,
      './server/store.ts': `const users: { name: string }[] = [];\nexport function add(name: string) { users.push({ name }); return users.length; }\nexport function all() { return users; }\n`,
      './server/functions/users.ts': `
import { add, all } from '../store';
export const getUser = define.function({ async get({ services }, id: string) { return all()[Number(id)]; } });
export const saveUser = define.function({ async post({ services }, name) { const count = add(name); try { return { count }; } finally { await Promise.resolve(); } } });
`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.server?.ok).toBe(true);
    if (build.server?.ok !== true) return;
    const machinery = /_MD\.|_data\.|_read_|_mutated_|_sourceStep/;
    // The folder, the entry, and the generated routes and `serve()` wrapper.
    for (const path of ['./server/store.ts', './server/functions/users.ts', './server/database.ts', './server.ts', GENERATED.registry, GENERATED.server]) {
      const code = build.server.output[path]!;
      // The entry hands `App` to `ssr` as a component value; nothing else of the runtime remains.
      expect([path, machinery.test(code.replaceAll('_MD.componentValue(App)', 'App'))]).toEqual([path, false]);
    }
    expect(build.server.output['./server/store.ts']).toContain('users.push({ name });');
    // The page still waits for `getUser`, in the server build as in the client's.
    expect(build.server.output['./src/App.tsx']).toContain('_data.');
    expect(build.client.ok && build.client.output['./src/App.tsx']).toContain('_data.');
  });

  it('keep server-only code that reads shared state plain, with no await boundaries and no runtime', async () => {
    // Found in Triaxis (2026-11-19): a server module that awaits and reads an array exported by
    // client code was emitted with `_MD.flushWritesBeforeAwait(...)` around its awaits but without
    // the runtime import, so the server threw "_MD is not defined" on the first request.
    const files = {
      ...FILES,
      './src/axes.ts': `export const axes = ['forex', 'crypto'];\n`,
      './server/access.ts': `
import { axes } from '../src/axes';
export async function held(session: Promise<string[]>) {
  const owned = await session;
  try { return axes.filter((axis) => owned.includes(axis)); } finally { await Promise.resolve(); }
}
`,
      './server/functions/users.ts': `
import { held } from '../access';
export const getUser = define.function({ async get({ services }, id: string) { return held(Promise.resolve([id])); } });
export const saveUser = define.function({ async post({ services }, name) { return { name }; } });
`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.server?.ok).toBe(true);
    if (build.server?.ok !== true) return;
    const access = build.server.output['./server/access.ts']!;
    expect(access).not.toMatch(/WritesBeforeAwait|WritesAfterAwait|_restoreBuild/);
    // Any runtime call left in the module must come with the runtime's import.
    if (/_MD\./.test(access)) {
      expect(access).toMatch(/import \* as _MD from/);
    }
  });

  it("keep the entry's route handlers plain, though it hands a component to ssr", async () => {
    // Found by `bench/meta-frameworks` (2026-12-25): naming `App` counted as rendering, so every
    // `await` and `try` in the entry got the browser's write flush and build recovery, in each request.
    const files = {
      ...FILES,
      './server.ts': `${FILES['./server.ts']}
app.post('/api/notes', async ({ request }) => {
  try { return { note: await request.json() }; } catch { return { note: null }; }
});
`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.server?.ok).toBe(true);
    if (build.server?.ok !== true) return;
    const entry = build.server.output['./server.ts']!;
    expect(entry).toContain('await request.json()');
    expect(entry).not.toMatch(/WritesBeforeAwait|WritesAfterAwait|_restoreBuild/);
    // The component is still handed over as one, with the runtime that needs.
    expect(entry).toContain('_MD.componentValue(App)');
    expect(entry).toMatch(/import \* as _MD from/);
  });

  it('read server code a source language owns like .ts: functions, services and #server/ modules', async () => {
    // `.toy` is TSX after a `// toy` line the author did not write: the TSX's offsets are all
    // one line below the authored ones. The compiler must know no particular language.
    const HEADER = '// written by the toy language\n';
    const toy: SourceLanguage = {
      extensions: ['.toy'],
      toTsx: (text) => ({ code: HEADER + text, origin: { original: (offset) => Math.max(0, offset - HEADER.length) } }),
    };
    // The same application, with its server modules (not `_middleware.ts`) written in `.toy`.
    const asToy = new Set(['./server/database.ts', './server/services.ts', './server/functions/users.ts']);
    const files = Object.fromEntries(Object.entries(FILES).map(([path, text]) => [asToy.has(path) ? path.replace(/\.ts$/, '.toy') : path, text]));

    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files), languages: [toy] }).build();
    expect(build.client.ok && build.server?.ok).toBe(true);
    if (!build.client.ok || build.server?.ok !== true) return;
    // The endpoint is named without the language's extension, and the facade is plain `.ts`.
    expect(build.functions.map((module) => module.moduleName)).toEqual(['users']);
    expect(build.client.output['./.auwla/functions/users.ts']).toContain('"/_fn/users/getUser"');
    expect(build.client.output[GENERATED.barrel]).toContain('./functions/users.ts');
    const registry = build.server.output[GENERATED.registry]!;
    expect(registry).toContain('from "../server/functions/users.toy"');
    expect(registry).toContain('import "../server/services.toy"');
    // `#server/database` found the `.toy` module, as a relative import would.
    expect(build.server.output['./server.ts']).toContain('from "./server/database.toy"');

    // An error in a language's server function is at its authored line, not the TSX's.
    const broken = { ...files, './server/functions/users.toy': 'export const helper = 1;' };
    const failed = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(broken), languages: [toy] }).build();
    expect(!failed.client.ok && { path: failed.client.error.path, line: failed.client.error.line }).toEqual({
      path: './server/functions/users.toy', line: 1,
    });
  });

  it('update both builds when a server function changes, naming what changed in each', async () => {
    const files = { ...FILES };
    const application = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    await application.build();

    files['./server/functions/users.ts'] = FILES['./server/functions/users.ts']!.replace("id: string", "id: string, full = false");
    const update = await application.update(['./server/functions/users.ts']);
    expect(update.client.changed).toContain('./.auwla/functions/users.ts');
    expect(update.server?.changed).toEqual(expect.arrayContaining(['./server/functions/users.ts', GENERATED.registry]));
  });

  it('join edits made while an update waits, and run updates one at a time', async () => {
    // Typing with auto-save: saves made while a build runs cost one more build together.
    const files: Record<string, string> = {
      './src/main.ts': FILES['./src/main.ts']!,
      './src/App.tsx': `import { Title } from './Title';\nexport function App() { return <main><Title /><p>one</p></main>; }`,
      './src/Title.tsx': 'export function Title() { return <h1>one</h1>; }',
    };
    const reads = new Map<string, number>();
    const host: ProjectHost = {
      readFile(path) {
        reads.set(path, (reads.get(path) ?? 0) + 1);
        return files[path];
      },
    };
    const application = createApplication({ client: './src/main.ts', host });
    await application.build();
    reads.clear();

    // Three saves before the first update starts: one update, which reads each file once.
    files['./src/App.tsx'] = files['./src/App.tsx']!.replace('<p>one</p>', '<p>two</p>');
    const first = application.update(['./src/App.tsx']);
    files['./src/Title.tsx'] = files['./src/Title.tsx']!.replace('one', 'two');
    const second = application.update(['./src/Title.tsx']);
    const third = application.update(['./src/App.tsx']);
    expect(second).toBe(first);
    expect(third).toBe(first);
    const joined = await first;
    expect([...joined.client.changed].sort()).toEqual(['./src/App.tsx', './src/Title.tsx']);
    expect(reads.get('./src/App.tsx')).toBe(1);
    expect(reads.get('./src/Title.tsx')).toBe(1);

    // An edit made while an update runs waits for it, then builds on what it compiled.
    files['./src/Title.tsx'] = files['./src/Title.tsx']!.replace('two', 'three');
    const running = application.update(['./src/Title.tsx']);
    await Promise.resolve();
    files['./src/App.tsx'] = files['./src/App.tsx']!.replace('<p>two</p>', '<p>three</p>');
    const after = application.update(['./src/App.tsx']);
    expect(after).not.toBe(running);
    const order: string[] = [];
    await Promise.all([running.then(() => order.push('running')), after.then(() => order.push('after'))]);
    expect(order).toEqual(['running', 'after']);
    const last = await after;
    expect(last.client.changed).toEqual(['./src/App.tsx']);
    expect(last.build.client.ok && last.build.client.output['./src/App.tsx']).toContain('three');
  });

  it('compile an edit for the browser first, and for the server once when it is asked for', async () => {
    const files: Record<string, string> = {
      ...FILES,
      './src/App.tsx': `import { Title } from './Title';\nexport function App() { return <main><Title /><p>one</p></main>; }`,
      './src/Title.tsx': 'export function Title() { return <h1>one</h1>; }',
      './server.ts': "import { App } from './src/App';\nexport default App;",
    };
    const application = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    const first = await application.build();
    expect(first.server?.modules).toContain('./src/App.tsx');

    files['./src/App.tsx'] = files['./src/App.tsx']!.replace('<p>one</p>', '<p>two</p>');
    const app = await application.updateClient(['./src/App.tsx']);
    expect(app.changed).toEqual(['./src/App.tsx']);
    expect(app.build.ok && app.build.output['./src/App.tsx']).toContain('two');

    // A second edit before the server's program was asked for: both reach it together, once.
    files['./src/Title.tsx'] = files['./src/Title.tsx']!.replace('one', 'two');
    const title = await application.updateClient(['./src/Title.tsx']);
    expect(title.changed).toEqual(['./src/Title.tsx']);
    const whole = await app.complete();
    expect(app.complete()).toBe(app.complete());
    expect([...whole.server!.changed].sort()).toEqual(['./src/App.tsx', './src/Title.tsx']);
    expect(whole.build.client).toBe(title.build);
    const later = await title.complete();
    expect(later.server).toEqual({ changed: [], removed: [] });
    expect(later.build.server).toEqual(whole.build.server!);
  });

  it('tell a mistake only the server program has when that program is compiled', async () => {
    const files: Record<string, string> = { ...FILES };
    const application = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    await application.build();
    files['./server.ts'] = 'export default function Broken() { return <main>{</main>; }';
    const update = await application.updateClient(['./server.ts']);
    expect(update.build.ok).toBe(true);
    expect((await update.complete()).build.server?.ok).toBe(false);
    // Asked for the whole application, both programs are up to date with every edit.
    files['./server.ts'] = FILES['./server.ts']!;
    await application.updateClient(['./server.ts']);
    expect((await application.build()).server?.ok).toBe(true);
  });

  it('keep an edit made while finding server functions failed', async () => {
    const files: Record<string, string> = { ...FILES };
    const application = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    await application.build();
    files['./server/functions/users.ts'] = 'export const helper = 1;';
    expect((await application.update(['./server/functions/users.ts'])).build.client.ok).toBe(false);
    files['./src/App.tsx'] = files['./src/App.tsx']!.replace('<main>', '<main title="edited">');
    expect((await application.update(['./src/App.tsx'])).build.client.ok).toBe(false);
    files['./server/functions/users.ts'] = FILES['./server/functions/users.ts']!;
    const fixed = await application.update(['./server/functions/users.ts']);
    expect(fixed.build.client.ok && fixed.build.client.output['./src/App.tsx']).toContain('edited');
  });

  it('keep the modules it uses when finding server functions fails, so the edit that fixes it counts', async () => {
    // A tool decides which edits concern the application from these modules (the Vite plugin's
    // hot updates). An empty list after this error ignored the fix, and its overlay stayed.
    const files = { ...FILES };
    const application = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    const good = await application.build();
    files['./server/functions/users.ts'] = 'export const helper = 1;';
    const broken = await application.update(['./server/functions/users.ts']);
    expect(broken.build.client.ok).toBe(false);
    expect(broken.build.client.modules).toEqual(good.client.modules);
    expect(broken.build.server?.modules).toEqual(good.server?.modules);
  });

  it('emit lightweight snapshot/stub facades on the server so browser SSE/WS transports stay out of server bundles', async () => {
    const files = {
      ...FILES,
      './server/functions/realtime.ts': `
import { define } from '@auwla/server';
export const feed = define.function({
  live: () => ['feed'],
  async get() { return [{ id: '1' }]; },
});
export const joinRoom = define.function({
  live: (_ctx, roomId: string) => ['room', roomId],
  async websocket(_ctx, roomId: string) {
    return {
      initial: () => ({ roomId }),
      receive: () => ({ ok: true }),
    };
  },
});
`,
      './src/App.tsx': `
import { feed, joinRoom } from '#server-functions';
export function App() {
  const items = feed();
  const room = joinRoom('main');
  return <main onClick={() => room.close()}>{items.length}</main>;
}
`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.client.ok).toBe(true);
    expect(build.server?.ok).toBe(true);
    if (!build.client.ok || !build.server?.ok) return;

    const clientFacade = build.client.output['./.auwla/functions/realtime.ts']!;
    const serverFacade = build.server.output['./.auwla/functions/realtime.ts']!;
    expect(clientFacade).toContain('createStreamingSource');
    expect(clientFacade).toContain('createSocketConnection');
    expect(serverFacade).toContain('createServerStreamingSource');
    expect(serverFacade).toContain('createServerSocketConnection');
    expect(serverFacade).not.toContain('createStreamingSource');
    expect(serverFacade).not.toContain('createSocketConnection');
  });

  it('resolves per-module #server-functions/<path> imports, nested paths, index files, and same-named functions', async () => {
    const files: Record<string, string> = {
      './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount(App, document.body);`,
      './src/App.tsx': `
import { list as listNotes } from '#server-functions/notes';
import { list as listUsers } from '#server-functions/admin/users';
import { status } from '#server-functions/health';
export function App() {
  return <main>{listNotes().length}:{listUsers().length}:{status().ok}</main>;
}
`,
      './server.ts': `import { serve } from '@auwla/server';\nimport { App } from './src/App';\nconst app = serve({});\napp.ssr(App);\nexport default app;`,
      './server/functions/notes.ts': `import { define } from '@auwla/server';\nexport const list = define.function({ async get() { return [{ id: '1' }]; } });`,
      './server/functions/admin/users.ts': `import { define } from '@auwla/server';\nexport const list = define.function({ async get() { return [{ id: 'u1' }]; } });`,
      './server/functions/health/index.ts': `import { define } from '@auwla/server';\nexport const status = define.function({ async get() { return { ok: true }; } });`,
    };
    const app = createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) });
    const build = await app.build();
    expect(build.client.ok, !build.client.ok ? build.client.error.message : '').toBe(true);
    expect(build.server?.ok, build.server && !build.server.ok ? build.server.error.message : '').toBe(true);
    if (!build.client.ok || !build.server?.ok) return;

    // Client imports point straight to each module's facade, with no flat barrel loaded.
    expect(build.client.output['./src/App.tsx']).toContain('../.auwla/functions/notes.ts');
    expect(build.client.output['./src/App.tsx']).toContain('../.auwla/functions/admin/users.ts');
    expect(build.client.output['./src/App.tsx']).toContain('../.auwla/functions/health/index.ts');
    expect(build.client.output['./.auwla/server-functions.ts']).toBeUndefined();

    // Per-module declarations use the right relative depth from `.auwla/functions/**`.
    const decls = declarationFiles(build);
    expect(decls['./.auwla/server-functions.d.ts']).toBeNull();
    expect(decls['./.auwla/functions/notes.d.ts']).toContain('from "../../server/functions/notes.js"');
    expect(decls['./.auwla/functions/notes.d.ts']).toContain('export declare function list');
    expect(decls['./.auwla/functions/admin/users.d.ts']).toContain('from "../../../server/functions/admin/users.js"');
    expect(decls['./.auwla/functions/admin/users.d.ts']).toContain('export declare function list');
    expect(decls['./.auwla/functions/health/index.d.ts']).toContain('from "../../../server/functions/health/index.js"');

    // Deleting a module marks its per-module `.d.ts` as null so tools remove it.
    delete files['./server/functions/health/index.ts'];
    files['./src/App.tsx'] = `
import { list as listNotes } from '#server-functions/notes';
import { list as listUsers } from '#server-functions/admin/users';
export function App() {
  return <main>{listNotes().length}:{listUsers().length}</main>;
}
`;
    const updated = await app.update(['./server/functions/health/index.ts', './src/App.tsx']);
    expect(updated.build.client.ok, !updated.build.client.ok ? updated.build.client.error.message : '').toBe(true);
    expect(declarationFiles(updated.build)['./.auwla/functions/health/index.d.ts']).toBeNull();
  });

  it('reports AW-S012 only when code imports the flat #server-functions barrel across colliding names', async () => {
    const files = {
      ...FILES,
      './src/App.tsx': `import { list } from '#server-functions';\nexport function App() { return <p>{list().length}</p>; }`,
      './server/functions/notes.ts': `import { define } from '@auwla/server';\nexport const list = define.function({ async get() { return ['a']; } });`,
      './server/functions/users.ts': `import { define } from '@auwla/server';\nexport const list = define.function({ async get() { return ['b']; } });`,
    };
    const build = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(files) }).build();
    expect(build.client.ok).toBe(false);
    if (build.client.ok) return;
    expect(build.client.error.explanation?.code).toBe('AW-S012');
    expect(build.client.error.message).toContain('#server-functions/<path>');
  });

  it('reports AW-S016 when #server-functions/<path> does not match a server function module or names middleware', async () => {
    const missing = {
      ...FILES,
      './src/App.tsx': `import { ghost } from '#server-functions/missing';\nexport function App() { return <p>{ghost()}</p>; }`,
    };
    const missingBuild = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(missing) }).build();
    expect(missingBuild.client.ok).toBe(false);
    if (!missingBuild.client.ok) {
      expect(missingBuild.client.error.explanation?.code).toBe('AW-S016');
      expect(missingBuild.client.error.message).toContain('#server-functions/missing');
    }

    const middleware = {
      ...FILES,
      './server/functions/_middleware.ts': `export const middleware = [];`,
      './src/App.tsx': `import { middleware } from '#server-functions/_middleware';\nexport function App() { return <p>{middleware.length}</p>; }`,
    };
    const middlewareBuild = await createApplication({ client: './src/main.ts', server: SERVER, host: memoryHost(middleware) }).build();
    expect(middlewareBuild.client.ok).toBe(false);
    if (!middlewareBuild.client.ok) {
      expect(middlewareBuild.client.error.explanation?.code).toBe('AW-S016');
    }
  });
});

/**
 * The dev server keeps the server's files to itself. It sent `server/secret.ts` and `app.db` to
 * whoever asked for them by address, as Vite serves the whole project folder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import auwla, { type AuwlaViteOptions } from '../src';
import { createDevServer, type NativeDevServer } from '../src/dev';

const SECRET = 'SECRET_OF_THE_SERVER';

/** An app every test starts from: a page, a server entry and a folder of server code. */
const APP: Record<string, string> = {
  'index.html': '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `export function App() { return <h1>Hello</h1>; }`,
  'server.ts': `import { serve } from '@auwla/server'; import { App } from './src/App'; import { define } from './server/define';
    export const inEntry = '${SECRET}'; const app = serve({ define }); app.ssr(App); export default app;`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server/secret.ts': `export const key = '${SECRET}';`,
};

interface Running {
  readonly root: string;
  readonly development: NativeDevServer;
  /** Asks both servers: the app's own, and Vite's, which the app's hands its files over to. */
  ask(path: string, headers?: Record<string, string>): Promise<{ readonly found: boolean; readonly text: string }[]>;
  /** The addresses that answer with the secret, as it is or in a data URL. */
  leaks(paths: readonly string[]): Promise<string[]>;
  close(): Promise<void>;
}

interface Setup {
  readonly files?: Record<string, string>;
  /** Symlinks: the path of each, and what it points at. */
  readonly links?: Record<string, string>;
  /** The project's folder in the temporary one, for an app with files beside it. */
  readonly folder?: string;
  readonly options?: Partial<AuwlaViteOptions>;
}

/**
 * A symlink. Windows lets anyone link a folder (a junction), but a file only with special rights:
 * without them that link is left out, and the tests of the folder's still tell.
 */
async function link(target: string, path: string): Promise<void> {
  const whole = resolve(dirname(path), target);
  if ((await stat(whole)).isDirectory()) return await symlink(process.platform === 'win32' ? whole : target, path, 'junction');
  await symlink(target, path).catch((error: NodeJS.ErrnoException) => {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
  });
}

async function start({ files = {}, links = {}, folder = '.', options = {} }: Setup): Promise<Running> {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(join(parent, 'server-files-'));
  const root = resolve(temporary, folder);
  for (const [path, text] of Object.entries({ ...APP, ...files })) {
    await mkdir(resolve(root, path, '..'), { recursive: true });
    await writeFile(resolve(root, path), text);
  }
  for (const [path, target] of Object.entries(links)) await link(target, resolve(root, path));
  const development = await createDevServer({
    root, configFile: false, logLevel: 'silent', server: { port: 0 },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', ...options })],
  });
  const address = development.vite.httpServer!.address();
  if (address === null || typeof address === 'string') throw new Error('Missing tooling address');
  const origins = [development.origin, `http://127.0.0.1:${address.port}`];
  const ask: Running['ask'] = (path, headers = {}) => Promise.all(origins.map(async (origin) => {
    const response = await fetch(origin + path, { headers });
    return { found: response.ok, text: await response.text() };
  }));
  expect((await ask('/', { accept: 'text/html', 'sec-fetch-dest': 'document' }))[0]!.text).toContain('Hello</h1>');
  return {
    root,
    development,
    ask,
    async leaks(paths) {
      const sent: string[] = [];
      for (const path of paths) {
        // As a page's script asks too: Vite then takes any address for a module.
        for (const answer of [...await ask(path), ...await ask(path, { 'sec-fetch-dest': 'script' })]) {
          if (answer.text.includes(SECRET) || answer.text.includes(btoa(SECRET))) sent.push(path);
        }
      }
      return [...new Set(sent)];
    },
    async close() {
      await development.close();
      await rm(temporary, { recursive: true, force: true });
    },
  };
}

describe('the dev server', () => {
  let app: Running;

  beforeAll(async () => {
    app = await start({
      files: {
        // The browser may have a database it imports itself, such as one for SQLite in the browser.
        'src/App.tsx': `import seed from './seed.db?url'; export function App() { return <h1 title={seed}>Hello</h1>; }`,
        'src/seed.db': 'seed for the browser',
        'public/shared.db': 'public for the browser',
        'server/keys.json': `{ "key": "${SECRET}" }`,
        'server/schema.sql': `-- ${SECRET}`,
        'server/prompt.txt': SECRET,
        'server/page.css': 'h1 { color: red; }',
        'server/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
        'server.css': 'h2 { color: blue; }',
        'server.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
        // Not part of the app, and it uses the server's code.
        'tools/check.ts': `import { key } from '../server/secret'; import data from '../server/keys.json'; import file from '../app.db?url'; console.log(key, data, file);`,
        'app.db': SECRET,
        'app.db-wal': SECRET,
        'data/users.sqlite': SECRET,
        // What an earlier build left.
        'dist/server.js': `const key = '${SECRET}';`,
        'dist/client/assets/main.js': 'built for the browser',
      },
      links: { 'linked.json': 'server/keys.json', 'src/linked.ts': '../server/secret.ts', 'notes': 'server' },
    });
  }, 30_000);

  afterAll(() => app.close());

  it('does not send a server file asked for by address', async () => {
    const { root } = app;
    expect(await app.leaks([
      '/server/secret.ts', '/server/secret.ts?raw', '/server/secret.ts?import', '/server/secret.ts?url&inline',
      '/server/secret', '/server/secret?import', '/server/secret.js', '/server/./functions/../secret.ts', '/%73erver/secret.ts', '//server/secret.ts',
      `/@fs${root}/server/secret.ts`, `/@fs/${root}/server/secret.ts?raw`, `/@id/${root}/server/secret.ts`, '/@id/server/secret.ts', '/@id//server/secret',
      '/server/keys.json', '/server/keys.json?raw', '/server/schema.sql', '/server/schema.sql?raw', '/server/prompt.txt', '/server/prompt.txt?raw',
      '/server.ts', '/server.ts?raw', '/server', '/server?import', '/server.js', `/@fs${root}/server.ts`,
      '/app.db', '/app.db?raw', '/app.db-wal', '/data/users.sqlite', `/@fs${root}/app.db`,
      '/SERVER/secret.ts', '/App.DB',
    ])).toEqual([]);
  });

  it('does not send one through a symlink', async () => {
    expect(await app.leaks([
      '/linked.json', '/linked.json?raw', '/linked.json?import', '/src/linked.ts', '/src/linked', '/src/linked?import',
      '/notes/secret.ts', '/notes/secret?import', '/notes/keys.json',
    ])).toEqual([]);
  });

  it('does not send the server an earlier build wrote', async () => {
    expect(await app.leaks(['/dist/server.js', '/dist/server.js?raw', '/dist/server?import'])).toEqual([]);
    for (const answer of await app.ask('/dist/client/assets/main.js?raw')) expect(answer.text).toContain('built for the browser');
  });

  it('does not take a file outside the app that uses the server\'s code for the browser\'s', async () => {
    // Vite follows the imports of whatever it is asked for, and the browser's own modules with
    // a query, whose server parts the compiler didn't take out.
    await app.ask('/tools/check.ts');
    await app.ask('/tools/check.ts?import');
    expect(await app.leaks([
      '/server/secret.ts', '/server/secret?import', '/server/keys.json', '/server/keys.json?import', '/app.db', '/app.db?raw',
    ])).toEqual([]);
  });

  it('leaves the addresses to the app\'s own pages', async () => {
    for (const path of ['/server', '/server/secret', '/server/users', '/users.db']) {
      const response = await fetch(app.development.origin + path, { headers: { accept: 'text/html', 'sec-fetch-dest': 'document' } });
      expect([path, response.status, (await response.text()).includes('Hello</h1>')]).toEqual([path, 200, true]);
    }
  });

  it('still sends what a page uses', async () => {
    for (const [path, text] of [
      ['/src/main.ts', 'mount'], ['/src/App.tsx', 'seed.db'], ['/src/seed.db', 'seed for the browser'],
      ['/shared.db', 'public for the browser'],
      ['/server/page.css', 'color: red'], ['/server/logo.svg', '<svg'],
      // Named like the entry, `server.ts`.
      ['/server.css', 'color: blue'], ['/server.svg', '<svg'],
    ] as const) {
      for (const answer of await app.ask(path)) expect([path, answer.found, answer.text.includes(text)]).toEqual([path, true, true]);
    }
  });
});

it('does not send the index of the server folder, when the entry is elsewhere', async () => {
  const app = await start({
    files: {
      'server/index.ts': `export const key = '${SECRET}';`,
      'server.ts': 'export {};', // Not the entry here.
      'app/main.ts': APP['server.ts']!.replace('./src/App', '../src/App').replace('./server/define', '../server/define'),
    },
    options: { serverEntry: 'app/main.ts' },
  });
  try {
    expect(await app.leaks(['/server', '/server?import', '/server/', '/server/?import', '/server/index?import', '/@id/server?import', '/app/main?import', '/app/main.ts'])).toEqual([]);
  } finally {
    await app.close();
  }
}, 30_000);

it('does not send a server folder that is beside the project', async () => {
  const app = await start({
    folder: 'web',
    files: {
      '../server/define.ts': APP['server/define.ts']!,
      '../server/secret.ts': APP['server/secret.ts']!,
      'server.ts': APP['server.ts']!.replace('./server/define', '../server/define'),
    },
    options: { server: '../server' },
  });
  try {
    const folder = resolve(app.root, '../server');
    expect(await app.leaks([
      `/@fs${folder}/secret.ts`, `/@fs${folder}/secret.ts?raw`, `/@fs${folder}/secret?import`, `/@id/${folder}/secret.ts`,
    ])).toEqual([]);
  } finally {
    await app.close();
  }
}, 30_000);

it('sends the components of an interactive server page, and nothing else of the server folder', async () => {
  const app = await start({
    files: {
      'src/App.tsx': `import { getBoard } from '#server-functions'; export function App() { const board = getBoard(); return <main><h1>Hello</h1>{board}</main>; }`,
      'server/functions/boards.tsx': `import { page } from '@auwla/server'; import { define } from '../define'; import { Board } from '../components/Board';
        import { key } from '../secret';
        export const getBoard = define.function({ async get() { return page(<Board count={key.length} />); } });`,
      'server/components/Board.tsx': `import { Counter } from './Counter'; export function Board({ count }) { return <section><p>{count}</p><Counter /></section>; }`,
      'server/components/Counter.tsx': `export let total = 0; export function Counter() { return <button onClick={() => { total++; }}>{total}</button>; }`,
    },
  });
  try {
    // The page reads the length of a secret, and gets nothing more of it.
    const [page] = await app.ask('/', { accept: 'text/html', 'sec-fetch-dest': 'document' });
    expect(page!.text).toContain(`<p>${SECRET.length}</p>`);
    expect(page!.text).not.toContain(SECRET);
    for (const path of ['/server/components/Board.tsx', '/server/components/Counter.tsx', '/server/components/Counter.aw.tsx']) {
      for (const answer of await app.ask(path)) expect([path, answer.found]).toEqual([path, true]);
    }
    expect(await app.leaks(['/server/secret.ts', '/server/functions/boards.tsx'])).toEqual([]);
    for (const answer of await app.ask('/server/functions/boards.tsx?raw')) expect(answer.text).not.toContain('key.length');
  } finally {
    await app.close();
  }
}, 30_000);

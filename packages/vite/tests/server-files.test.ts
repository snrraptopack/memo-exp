/**
 * The dev server keeps the server's files to itself. It sent `server/secret.ts` and `app.db` to
 * whoever asked for them by address, as Vite serves the whole project folder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import auwla from '../src';
import { createDevServer, type NativeDevServer } from '../src/dev';

const SECRET = 'SECRET_OF_THE_SERVER';
let root: string;
let development: NativeDevServer;

beforeAll(async () => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  root = await mkdtemp(join(parent, 'server-files-'));
  const files: Record<string, string> = {
    'index.html': '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
    'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
    // The browser may have a database it imports itself, such as one for SQLite in the browser.
    'src/App.tsx': `import seed from './seed.db?url'; export function App() { return <h1 title={seed}>Hello</h1>; }`,
    'src/seed.db': 'seed for the browser',
    'server.ts': `import { serve } from '@auwla/server'; import { App } from './src/App'; import { define } from './server/define';
      export const inEntry = '${SECRET}'; const app = serve({ define }); app.ssr(App); export default app;`,
    'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
    'server/secret.ts': `export const key = '${SECRET}';`,
    'server/keys.json': `{ "key": "${SECRET}" }`,
    'server/schema.sql': `-- ${SECRET}`,
    'server/page.css': 'h1 { color: red; }',
    'server/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'app.db': SECRET,
    'app.db-wal': SECRET,
    'data/users.sqlite': SECRET,
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(resolve(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  development = await createDevServer({
    root, configFile: false, logLevel: 'silent', server: { port: 0 },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
  });
  expect(await (await fetch(development.origin)).text()).toContain('Hello</h1>');
}, 30_000);

afterAll(async () => {
  await development.close();
  await rm(root, { recursive: true, force: true });
});

/** Asks both servers: the app's own, and Vite's, which the app's hands its files over to. */
async function ask(path: string): Promise<{ readonly found: boolean; readonly text: string }[]> {
  const address = development.vite.httpServer!.address();
  if (address === null || typeof address === 'string') throw new Error('Missing tooling address');
  return Promise.all([development.origin, `http://127.0.0.1:${address.port}`].map(async (origin) => {
    const response = await fetch(origin + path);
    return { found: response.ok, text: await response.text() };
  }));
}

describe('a server file asked for by address', () => {
  const paths = () => [
    '/server/secret.ts', '/server/secret.ts?raw', '/server/secret.ts?import', '/server/secret.ts?url&inline',
    '/server/secret', '/server/./functions/../secret.ts', '/%73erver/secret.ts', '//server/secret.ts',
    `/@fs${root}/server/secret.ts`, `/@fs/${root}/server/secret.ts?raw`, `/@id/${root}/server/secret.ts`, '/@id/server/secret.ts',
    '/server/keys.json', '/server/keys.json?raw', '/server/schema.sql', '/server/schema.sql?raw',
    '/server.ts', '/server.ts?raw', '/server', `/@fs${root}/server.ts`,
    '/app.db', '/app.db?raw', '/app.db-wal', '/data/users.sqlite', `/@fs${root}/app.db`,
    '/SERVER/secret.ts', '/App.DB',
  ];

  it('is not sent', async () => {
    const sent: string[] = [];
    for (const path of paths()) {
      for (const answer of await ask(path)) if (answer.text.includes(SECRET) || answer.text.includes(btoa(SECRET))) sent.push(path);
    }
    expect(sent).toEqual([]);
  });
});

it('leaves the addresses to the app\'s own pages', async () => {
  for (const path of ['/server', '/server/secret', '/server/users', '/users.db']) {
    const response = await fetch(development.origin + path, { headers: { accept: 'text/html', 'sec-fetch-dest': 'document' } });
    expect([path, response.status, (await response.text()).includes('Hello</h1>')]).toEqual([path, 200, true]);
  }
});

it('still sends what a page uses', async () => {
  for (const [path, text] of [
    ['/src/main.ts', 'mount'], ['/src/App.tsx', 'seed.db'], ['/src/seed.db', 'seed for the browser'],
    ['/server/page.css', 'color: red'], ['/server/logo.svg', '<svg'],
  ] as const) {
    for (const answer of await ask(path)) expect([path, answer.found, answer.text.includes(text)]).toEqual([path, true, true]);
  }
});

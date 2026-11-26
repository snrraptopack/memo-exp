/**
 * Live reads rendered by a built server: one at module level (`export const me = getMe()`, which
 * Conduit's session uses) and one in a component. The server's HTML must hold both values; a server
 * render that fails sends an empty root, and the browser renders the page instead.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import memoizedDom from '../src';

let fixture: string | undefined;
afterEach(async () => {
  if (fixture) await rm(fixture, { recursive: true, force: true });
  fixture = undefined;
});

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Live</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@memoized-dom/runtime'; import { App } from './App'; mount('root', App);`,
  'src/session.ts': `import { getMe } from '#server-functions';\nexport const me = getMe();`,
  'src/App.tsx': `import { getCount } from '#server-functions';
import { me } from './session';
export function App() {
  const count = getCount();
  return <main><p data-me>{me?.name ?? 'nobody'}</p><p data-count>{count}</p></main>;
}`,
  'server/define.ts': `import { createDefine } from '@memoized-dom/server'; export const define = createDefine();`,
  'server/functions/live.ts': `import { define } from '../define';
export const getMe = define.function({ live: () => ['me'], async get() { return { name: 'Ada' }; } });
export const getCount = define.function({ live: () => ['count'], async get() { return 7; } });`,
  'server.ts': `import { serve } from '@memoized-dom/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define }); app.ssr(App); export default app;`,
};

const COMPONENT_ONLY = `import { getCount } from '#server-functions';
export function App() {
  const count = getCount();
  return <main><p data-me>Ada</p><p data-count>{count}</p></main>;
}`;
const MODULE_ONLY = `import { me } from './session';
export function App() {
  return <main><p data-me>{me?.name ?? 'nobody'}</p><p data-count>7</p></main>;
}`;

it.each([['both', FILES['src/App.tsx']!], ['component', COMPONENT_ONLY], ['module', MODULE_ONLY]])('renders %s live reads on a built server', async (_name, app) => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'live-ssr-built-'));
  for (const [name, text] of Object.entries({ ...FILES, 'src/App.tsx': app })) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [memoizedDom({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  const html = (await (await backend.default.fetch(new Request('http://localhost/'))).text()).replace(/<!--[^>]*-->/g, '');
  expect(html).toMatch(/<p data-me[^>]*>Ada<\/p>/);
  expect(html).toMatch(/<p data-count[^>]*>7<\/p>/);
}, 120_000);

/** When a server's build holds only the program that writes a page whole (`whole-pages.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../pipeline';

const APP = "export function App() { let n = 0; return <main onClick={() => { n++; }}>{n}</main>; }";

/** Whether the server kept what streams a page, for a server entry and the app's other modules. */
function streams(server: string, more: Record<string, string> = {}): boolean {
  const output = compileModules({ './server.ts': server, './App.tsx': APP, ...more }, {
    entries: ['./server.ts'], routedEnvironment: 'server', wholePages: 'detect', serverOnly: ['./server.ts'], runtimePath: '@auwla/runtime',
  });
  const view = output['./App.tsx']!.includes('createViewTemplate(');
  expect(output['./App.tsx']!.includes('needsView()')).toBe(!view);
  return view;
}

const START = "import { serve } from '@auwla/server'; import { App } from './App';";

type Example = readonly [name: string, server: string, more?: Record<string, string>];

describe('one program when every page is sent whole', () => {
  const examples: readonly Example[] = [
    ['by default', `${START} const app = serve(); app.get('/api', () => 1); app.ssr(App); export default app;`],
    ['with options', `${START} import { define } from './define'; const app = serve({ define, port: 3000, render: { timeout: 50 } }); app.ssr(App); export default app;`],
    ['with a policy', `${START} const app = serve(); app.ssr('/admin', App, { mode: 'resolve', timeout: 9 }); app.ssr(App, { mode: 'shell', delivery: 'buffer' }); export { app };`],
    ['registered in a chain', `${START} const app = serve().get('/a', () => 1).ssr(App, { mode: 'resolve' }); export default app;`],
    ['under two names', `${START} const app = serve(); const api = app.use(() => {}); api.ssr(App); export default app;`],
    ['with its fetch given to a host', `${START} const app = serve(); app.ssr(App); Bun.serve({ fetch: app.fetch });`],
    ['from an app another module extends', `${START} import { app } from './routes'; app.ssr(App); export default app;`, { './routes.ts': "import { serve } from '@auwla/server'; export const app = serve(); app.get('/a', () => 1);" }],
  ];
  for (const [name, server, more] of examples) {
    it(name, () => expect(streams(server, { './define.ts': 'export const define = {};', ...more })).toBe(false));
  }
});

describe('both programs when a page can stream, or that cannot be read', () => {
  const examples: readonly Example[] = [
    ['a policy streams', `${START} const app = serve(); app.ssr(App, { mode: 'stream' }); export default app;`],
    ['the server streams by default', `${START} const app = serve({ render: { mode: 'stream' } }); app.ssr(App); export default app;`],
    ['a mode is worked out', `${START} const app = serve(); app.ssr(App, { mode: process.env.MODE }); export default app;`],
    ['a policy is a value', `${START} const policy = {}; const app = serve(); app.ssr(App, policy); export default app;`],
    ['options are spread', `${START} const options = {}; const app = serve({ ...options }); app.ssr(App); export default app;`],
    ['the app is given away', `${START} import { extend } from 'extension'; const app = serve(); extend(app); app.ssr(App); export default app;`],
    ['a page is rendered to a string', "import { renderToString } from '@auwla/server'; import { App } from './App'; export default () => renderToString(App);"],
    ['a function sends a server page', `${START} import './list'; const app = serve(); app.ssr(App); export default app;`, { './list.tsx': "import { page } from '@auwla/server'; export const list = () => page(<p>one</p>);" }],
    // An empty page was sent for these, whose policy no one read (review of 2026-12-27).
    ['the registration is taken as a value', `${START} const app = serve(); const register = app.ssr; register(App, { mode: 'stream' }); export default app;`],
    ['it is taken apart', `${START} const app = serve(); const { ssr } = app; ssr(App, { mode: 'stream' }); export default app;`],
    ['it is bound', `${START} const app = serve(); app.ssr.bind(app)(App, { mode: 'stream' }); export default app;`],
    ['it is called with call', `${START} const app = serve(); app.ssr.call(null, App, { mode: 'stream' }); export default app;`],
    ['its name is worked out', `${START} const app = serve(); app[process.env.HOW](App, { mode: 'stream' }); export default app;`],
    ['a policy is spread', `${START} const app = serve(); app.ssr(App, { ...{ mode: 'stream' } }); export default app;`],
    ['a policy names its mode twice', `${START} const app = serve(); app.ssr(App, { mode: 'resolve', mode: 'stream' }); export default app;`],
    ['another name of the app is given away', `${START} import { extend } from 'extension'; const app = serve(); const api = app.get('/a', () => 1); extend(api); app.ssr(App); export default app;`],
    ['what a registration returns is given away', `${START} import { extend } from 'extension'; const app = serve(); extend(app.get('/a', () => 1)); app.ssr(App); export default app;`],
    ['serve has another name', `${START} const start = serve; const app = serve(); const other = start({ render: { mode: 'stream' } }); app.ssr(App); export default app;`],
    ['the app is reached through its module', `${START} import * as routes from './routes'; routes.app['ss' + 'r'](App, { mode: 'stream' }); export default routes.app;`, { './routes.ts': "import { serve } from '@auwla/server'; export const app = serve();" }],
    ['the app is another module\'s default', `${START} import app from './routes'; const register = app.ssr; register(App, { mode: 'stream' }); export default app;`, { './routes.ts': "import { serve } from '@auwla/server'; const app = serve(); export default app;" }],
    ['nothing is served', "import { App } from './App'; export { App };"],
  ];
  for (const [name, server, more] of examples) it(name, () => expect(streams(server, more)).toBe(true));
});

it('keeps what prints a list that is captured into one buffer', () => {
  const app = `import { $fetch } from '@auwla/data';
    export function App() { const got = $fetch('/list'); const shown = got.rows.filter((row) => row.on);
      return <ul>{shown.map((row) => <li key={row.id}>{row.name}</li>)}</ul>; }`;
  const output = compileModules({ './App.tsx': app }, { entries: ['./App.tsx'], routedEnvironment: 'server', wholePages: true, runtimePath: '@auwla/runtime' })['./App.tsx']!;
  const [, program] = /createPrintedList\([^,]+, \w+, (\w+),/.exec(output)!;
  const [declared] = new RegExp(`const ${program} = [\\s\\S]*?\\n\\S`).exec(output)!;
  expect(declared).toContain('print: { template:');
  expect(declared).not.toContain('mount(');
});

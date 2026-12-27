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

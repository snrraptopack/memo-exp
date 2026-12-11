import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupBeforeClone } from '../../../../test-support/built';
import { auwla, auwlaApplication } from './bun';
import { createProject, fileSystemHost } from '.';

// Inside the package (not `src/`), so a build finds the workspace's packages as an app finds its own.
const root = mkdtempSync(join(import.meta.dir, '../../.bun-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, text: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
}

// Read through a namespace, a module with state keeps its readers in a companion output, which
// exists only in the build (`linking.md`).
write('src/main.tsx', `
import { mount } from '@auwla/runtime';
import * as app from './App';
mount(app.App, document.body);
`);
write('src/App.tsx', `
import { Title } from './Title';
import './styles.css';
export let clicks = 0;
export function App() { return <main><Title text="hi" /><button onClick={() => clicks++}>{clicks}</button></main>; }
`);
write('src/Title.tsx', 'export function Title({ text }: { text: string }) { return <h1>{text}</h1>; }');
write('src/styles.css', 'main { color: red; }');

describe('client builds', () => {
  it('bundle an app, its modules compiled and its companion outputs found', async () => {
    // The app has a companion output, which Bun must resolve through the plugin.
    const project = await createProject({ entries: ['./src/main.tsx'], host: fileSystemHost(root) }).build();
    expect(project.ok && Object.keys(project.output).some((path) => /\.aw\./.test(path))).toBe(true);

    const result = await Bun.build({
      entrypoints: [join(root, 'src/main.tsx')],
      plugins: [auwla({ client: './src/main.tsx', root })],
      external: ['@auwla/*'],
      sourcemap: 'external',
    });

    expect(result.success).toBe(true);
    const script = result.outputs.find((output) => output.path.endsWith('.js'))!;
    const code = await script.text();
    // Compiled: templates instead of JSX calls, and the runtime imported by the output.
    expect(code).toContain('createTemplateCache');
    expect(code).not.toContain('jsx(');
    expect(code).toContain('@auwla/runtime');
    // The styles went to Bun, as a bundler's asset.
    expect(result.outputs.some((output) => output.path.endsWith('.css'))).toBe(true);
  });

  it("leave out of a lazy route's chunk the exports its route doesn't load", async () => {
    // As the command line and Vite check: the same compiler output, so the tools don't drift
    // (review 2026-12-03: `() => import(…)` kept them).
    write('detail/src/main.tsx', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('detail/src/App.tsx', `import { Detail } from './Detail';\nexport function App() { return <main><p route="/">Home</p><Detail route="/detail" /></main>; }\n`);
    write('detail/src/Detail.tsx', [
      `export function Detail() { return <section>DetailMarker</section>; }`,
      `export function unused() { return 'UnusedExportMarker'; }`,
    ].join('\n'));
    const app = join(root, 'detail');
    const result = await Bun.build({
      entrypoints: [join(app, 'src/main.tsx')],
      plugins: [auwla({ client: './src/main.tsx', root: app })],
      external: ['@auwla/*'],
      splitting: true,
    });

    expect(result.success).toBe(true);
    const texts = await Promise.all(result.outputs.filter((output) => output.path.endsWith('.js')).map((output) => output.text()));
    // Its own chunk: the route's component loads with the route.
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.some((text) => text.includes('DetailMarker'))).toBe(true);
    expect(texts.some((text) => text.includes('UnusedExportMarker'))).toBe(false);
  });

  it('build a component whose setup runs nothing as only its clone', async () => {
    // As the command line and Vite check (`core/emit/dom.ts`, `inert`): no build frame before it.
    write('inert/src/main.tsx', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('inert/src/App.tsx', `export function Logo() { return <svg viewBox="0 0 2 2"><path d="M0 0h2" /></svg>; }
export function App() { let n = 0; return <main><button onClick={() => n++}>{n}</button><Logo /></main>; }\n`);
    const app = join(root, 'inert');
    const result = await Bun.build({
      entrypoints: [join(app, 'src/main.tsx')],
      plugins: [auwla({ client: './src/main.tsx', root: app })],
      external: ['@auwla/*'],
      minify: true,
    });

    expect(result.success).toBe(true);
    const code = (await Promise.all(result.outputs.filter((output) => output.path.endsWith('.js')).map((output) => output.text()))).join('\n');
    const setup = setupBeforeClone(code, '0 0 2 2');
    expect(setup).toBeDefined();
    expect(setup).not.toContain('.enter(');
  });

  it('show lazy pages side by side through one call, a row each', async () => {
    // As the command line and Vite check (`core/emit/route-runs.ts`): a row, which minifying
    // keeps, pairs each route's region with its page's key.
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('run/src/main.tsx', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) write(`run/src/${name}.tsx`, `export function ${name}() { return <h1>${name}Marker</h1>; }\n`);
    write('run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" />`).join('')}</main>; }\n`);
    const app = join(root, 'run');
    const result = await Bun.build({
      entrypoints: [join(app, 'src/main.tsx')],
      plugins: [auwla({ client: './src/main.tsx', root: app })],
      external: ['@auwla/*'],
      splitting: true,
      minify: true,
    });

    expect(result.success).toBe(true);
    const texts = await Promise.all(result.outputs.filter((output) => output.path.endsWith('.js')).map((output) => output.text()));
    expect(texts.some((text) => /\[(["'`])[^"'`]*#route:App\/Page1:%2Fpage1\1,\s*(["'`])[^"'`]*#Page1\2\]/.test(text))).toBe(true);
    // Each page still loads with its route.
    expect(texts.filter((text) => text.includes('Page1Marker'))).toHaveLength(1);
    expect(texts.some((text) => text.includes('Page1Marker') && text.includes('Page2Marker'))).toBe(false);
  });

  it('keep the imports of pages side by side', async () => {
    // As the command line and Vite check. Review 2026-12-04: rows held these literals
    // (`import(_row[2])`), which a bundler cannot follow (compiler `core/emit/route-runs.ts`).
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('imports-run/src/main.tsx', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) {
      write(`imports-run/src/${name}.tsx`, `export function ${name}(props) { return <button onClick={props.load}>${name}</button>; }\n`);
      write(`imports-run/src/data-${name}.ts`, `export const data = '${name}DataMarker';\n`);
    }
    write('imports-run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" load={() => import('./data-${name}')} />`).join('')}</main>; }\n`);
    const app = join(root, 'imports-run');
    const result = await Bun.build({
      entrypoints: [join(app, 'src/main.tsx')],
      plugins: [auwla({ client: './src/main.tsx', root: app })],
      external: ['@auwla/*'],
      splitting: true,
    });

    expect(result.success).toBe(true);
    const text = (await Promise.all(result.outputs.filter((output) => output.path.endsWith('.js')).map((output) => output.text()))).join('\n');
    for (const name of names) expect(text).toContain(`${name}DataMarker`);
  });

  it('report a compile error with its module', async () => {
    write('src/Broken.tsx', 'export function Broken() { return <p>{</p>; }');
    write('src/broken-main.tsx', `import { Broken } from './Broken'; console.log(Broken);`);
    const result = await Bun.build({
      entrypoints: [join(root, 'src/broken-main.tsx')],
      plugins: [auwla({ client: './src/broken-main.tsx', root })],
      external: ['@auwla/*'],
      throw: false,
    });
    expect(result.success).toBe(false);
    expect(result.logs.map((log) => log.message).join('\n')).toContain('Broken.tsx');
  });

  // A build script isn't always type-checked, so these reach the plugin as written.
  it('answer a missing or empty client entry with AW-P002', () => {
    const untyped = <T>(make: T) => make as unknown as (options?: unknown) => unknown;
    expect(() => untyped(auwla)()).toThrow('auwla: `auwla()` has no `client` option (the Bun build options)');
    expect(() => untyped(auwlaApplication)({ root })).toThrow('auwla: `auwla()` has no `client` option');
    expect(() => auwla({ client: '', root })).toThrow('auwla: The `client` option of `auwla()` is empty');
  });
});

describe('builds after an edit', () => {
  // A project keeps the modules it has read (`project.ts`); a build after an edit must read the
  // edited file again, or it serves the old source. A watching `Bun.build` reuses its plugin.
  write('edits/main.tsx', `import { mount } from '@auwla/runtime';\nimport { Note } from './Note';\nmount(Note, document.body);\n`);
  const note = (text: string) => write('edits/Note.tsx', `export function Note() { return <p>${text}</p>; }`);
  const bundle = async (plugin: Parameters<typeof Bun.build>[0]['plugins']) => {
    const result = await Bun.build({ entrypoints: [join(root, 'edits/main.tsx')], plugins: plugin, external: ['@auwla/*'], throw: false });
    expect(result.logs.map((log) => String(log.message))).toEqual([]);
    return result.outputs[0]!.text();
  };

  it('a reused plugin reads the app again for each Bun.build', async () => {
    note('first draft');
    const plugin = auwla({ client: './edits/main.tsx', root });
    expect(await bundle([plugin])).toContain('first draft');
    note('second draft');
    expect(await bundle([plugin])).toContain('second draft');
  });

  it('rebuild reads again the files it is given', async () => {
    note('first draft');
    const app = auwlaApplication({ client: './edits/main.tsx', root });
    expect(await bundle([app.plugin('client')])).toContain('first draft');
    note('second draft');
    // Without a rebuild, the plugin serves the build it has.
    expect(await bundle([app.plugin('client')])).toContain('first draft');
    await app.rebuild(['edits/Note.tsx']);
    expect(await bundle([app.plugin('client')])).toContain('second draft');
    // With no files named, every file is read again.
    note('third draft');
    await app.rebuild();
    expect(await bundle([app.plugin('client')])).toContain('third draft');
  });
});

describe('server builds', () => {
  write('app/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
  write('app/src/Page.tsx', `
const greeting = 'Hello from the server';
export function Page() { return <main><h1>{greeting}</h1><p>rendered</p></main>; }
`);
  write('app/server.ts', `
import { serve } from '@auwla/server';
import { Page } from './src/Page';
import { define } from '#server/define';
import { greet } from '#server/greet';
const app = serve({ define });
app.ssr(Page);
app.get('/health', () => Response.json({ ok: true, greeting: greet('health') }));
export default app;
`);
  write('app/server/greet.ts', 'export function greet(name: string) { return `hi ${name}`; }');
  write('app/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
  write('app/server/functions/users.ts', `
import { define } from '../define';
import { greet } from '../greet';
export const getUser = define.function({ async get(_context, id: string) { return { id, name: greet(id) }; } });
`);

  const delivery = `export default {
    document: () => '<!doctype html><html><head><title>t</title></head><body><div id="root"><!--ssr-outlet--></div></body></html>',
    assets: () => undefined,
  };`;

  it('bundle a server that renders pages and answers its server functions', async () => {
    const appRoot = join(root, 'app');
    const result = await Bun.build({
      entrypoints: [join(appRoot, 'server.ts')],
      outdir: join(appRoot, 'dist'),
      target: 'bun',
      plugins: [auwla({
        client: './src/main.ts', server: { entry: './server.ts', folder: './server' }, target: 'server', delivery, root: appRoot,
      })],
      throw: false,
    });
    expect(result.logs.map((log) => String(log.message))).toEqual([]);
    expect(result.success).toBe(true);

    const { default: app } = await import(pathToFileURL(join(appRoot, 'dist', 'server.js')).href);
    const page = await app.fetch(new Request('http://localhost/'));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('<h1>Hello from the server</h1>');
    expect(html).toContain('<div id="root">');

    const health = await app.fetch(new Request('http://localhost/health'));
    expect(await health.json()).toEqual({ ok: true, greeting: 'hi health' });

    const user = await app.fetch(new Request('http://localhost/_fn/users/getUser?id=7'));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: '7', name: 'hi 7' });
  });

  it('share one compiled application between a client and a server build', async () => {
    const appRoot = join(root, 'app');
    const app = auwlaApplication({ client: './src/main.ts', server: { entry: './server.ts', folder: './server' }, delivery, root: appRoot });
    const first = app.build();
    const client = await Bun.build({
      entrypoints: [join(appRoot, 'src/main.ts')], outdir: join(appRoot, 'shared-client'),
      plugins: [app.plugin('client')], external: ['@auwla/*'], throw: false,
    });
    const server = await Bun.build({
      entrypoints: [join(appRoot, 'server.ts')], outdir: join(appRoot, 'shared-server'), target: 'bun',
      plugins: [app.plugin('server')], throw: false,
    });
    expect([client.success, server.success]).toEqual([true, true]);
    // Both builds read the one build the application made: it compiled once.
    expect(app.build()).toBe(first);

    const { default: served } = await import(pathToFileURL(join(appRoot, 'shared-server', 'server.js')).href);
    expect(await (await served.fetch(new Request('http://localhost/'))).text()).toContain('<h1>Hello from the server</h1>');
    // `rebuild()` compiles again, for the builds that follow.
    const again = app.rebuild();
    expect(again).not.toBe(first);
    expect(app.build()).toBe(again);
    await again;
  });
});

/**
 * The Vite plugin over the compiler's applications (`src/plugin.ts`): builds, dev transforms,
 * hot updates and errors, and a full-stack build serving its page and a server function.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build, createBuilder, createServer, type ViteDevServer } from 'vite';
import { setupBeforeClone } from '../../../test-support/built';
import { waitFor } from '../../../test-support/helpers';
import auwla from '../src';
import { createDevServer, type NativeDevServer } from '../src/dev';

// Inside the package, so a build finds the workspace's packages as an app finds its own.
const root = mkdtempSync(join(import.meta.dir, '../.next-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let server: ViteDevServer | undefined;
let nativeServer: NativeDevServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  await nativeServer?.close();
  nativeServer = undefined;
});

function write(path: string, text: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A counter app under `folder`, importing its label through the `@` alias. */
function clientApp(folder: string): string {
  write(`${folder}/index.html`, '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
  write(`${folder}/src/main.ts`, `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
  write(`${folder}/src/App.tsx`, `import { label } from '@/label';\nexport function App() {\n  let count = 0;\n  return <button onClick={() => count++}>{label} {count}</button>;\n}\n`);
  write(`${folder}/src/label.ts`, `export let label = 'Count';\nexport function rename(next: string) { label = next; }\n`);
  return join(root, folder);
}

/** The folder's Windows short spelling (`C:\Users\THEOPH~1\…`), or null where there is none. */
function shortName(folder: string): string | null {
  if (process.platform !== 'win32') return null;
  // Verbatim, since Node's quoting of arguments would reach `cmd` as part of the path.
  const result = spawnSync('cmd', ['/d', '/c', `for %A in ("${folder}") do @echo %~sA`], {
    encoding: 'utf8', windowsVerbatimArguments: true,
  });
  const short = result.stdout.trim();
  return result.status === 0 && short !== '' && short !== folder ? short : null;
}

function viteConfig(app: string) {
  return {
    root: app,
    configFile: false as const,
    logLevel: 'silent' as const,
    resolve: { alias: { '@': join(app, 'src') } },
    plugins: [auwla({ clientEntry: 'src/main.ts' })],
  };
}

describe('the Vite plugin', () => {
  it('builds a client app, resolving aliases through Vite', async () => {
    const app = clientApp('client');
    await build(viteConfig(app));

    const assets = join(app, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'));
    expect(scripts).toHaveLength(1);
    const bundle = readFileSync(join(assets, scripts[0]!), 'utf8');
    expect(bundle).toContain('Count');
    // Compiled: no JSX runtime, and no hot replacement in a build.
    expect(bundle).not.toContain('jsx');
    expect(bundle).not.toContain('acceptComponents');
  });

  it('reports what the first page and each route load, and fails a build over its budget', async () => {
    write('report/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('report/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('report/src/App.tsx', `import { Profile } from './Profile';\nexport function App() { return <main><p route="/">Home</p><Profile route="/profile" /></main>; }\n`);
    write('report/src/Profile.tsx', `import './profile.css';\nexport function Profile() { return <h2 class="profile">ProfileMarker</h2>; }\n`);
    write('report/src/profile.css', '.profile { color: rebeccapurple; }\n');
    const app = join(root, 'report');
    const config = (budget: { route: string }) => ({
      root: app, configFile: false as const, logLevel: 'silent' as const,
      plugins: [auwla({ clientEntry: 'src/main.ts', budget })],
    });
    await build(config({ route: '200 kB' }));

    const report = JSON.parse(readFileSync(join(app, '.auwla', 'build-report.json'), 'utf8'));
    const files = readdirSync(join(app, 'dist', 'assets'));
    const profileChunk = files.find((file) => file.endsWith('.js') && readFileSync(join(app, 'dist', 'assets', file), 'utf8').includes('ProfileMarker'))!;
    const profileCss = files.find((file) => file.endsWith('.css'))!;
    expect(report.initial.files).not.toContain(`assets/${profileChunk}`);
    expect(report.initial.js.gzip).toBeGreaterThan(0);
    const [home, profile] = report.routes;
    expect(home).toMatchObject({ pattern: '/', adds: { files: [] } });
    expect(profile.pattern).toBe('/profile');
    expect(profile.adds.files).toEqual([`assets/${profileChunk}`, `assets/${profileCss}`].sort());
    // Vite names the app's modules; the compiler shares the chunk's minified size out among them.
    expect(report.emitted.modules.find((module: { path: string }) => module.path === './src/Profile.tsx').shipped).toBeGreaterThan(0);
    expect(report.packages.map((entry: { name: string }) => entry.name)).toContain('@auwla/runtime');

    await expect(build(config({ route: '1 kB' }))).rejects.toThrow(/budget allows: \/ loads .*\[AW-P007\]/s);
  }, 60_000);

  it('gives each route page of one module a chunk of its own', async () => {
    write('pages/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('pages/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('pages/src/App.tsx', `import { Board, Editor } from './Pages';\nexport function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }\n`);
    write('pages/src/Pages.tsx', [
      `import { Table } from './Table';`,
      `import { Form } from './Form';`,
      `export function Board() { return <section><Table /></section>; }`,
      `export function Editor() { return <section><Form /></section>; }`,
    ].join('\n'));
    write('pages/src/Table.tsx', `export function Table() { return <table>TableMarker</table>; }\n`);
    write('pages/src/Form.tsx', `export function Form() { return <form>FormMarker</form>; }\n`);
    const app = join(root, 'pages');
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const report = JSON.parse(readFileSync(join(app, '.auwla', 'build-report.json'), 'utf8'));
    const holding = (marker: string) => (route: { adds: { files: string[] } }) => route.adds.files
      .some((file) => readFileSync(join(app, 'dist', file), 'utf8').includes(marker));
    const board = report.routes.find((route: { pattern: string }) => route.pattern === '/board');
    const editor = report.routes.find((route: { pattern: string }) => route.pattern === '/edit');
    expect(holding('TableMarker')(board)).toBe(true);
    expect(holding('FormMarker')(board)).toBe(false);
    expect(holding('FormMarker')(editor)).toBe(true);
    expect(holding('TableMarker')(editor)).toBe(false);
  }, 60_000);

  it("leaves out of a lazy route's chunk the exports its route doesn't load", async () => {
    // The loader reads the page's export by name (`.then((m) => m["Detail"])`), so the bundler
    // drops the module's others (review 2026-12-03: `() => import(…)` kept them).
    write('detail/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('detail/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('detail/src/App.tsx', `import { Detail } from './Detail';\nexport function App() { return <main><p route="/">Home</p><Detail route="/detail" /></main>; }\n`);
    write('detail/src/Detail.tsx', [
      `export function Detail() { return <section>DetailMarker</section>; }`,
      `export function unused() { return 'UnusedExportMarker'; }`,
    ].join('\n'));
    const app = join(root, 'detail');
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(assets, file), 'utf8'));
    expect(scripts.some((code) => code.includes('DetailMarker'))).toBe(true);
    expect(scripts.some((code) => code.includes('UnusedExportMarker'))).toBe(false);
  }, 60_000);

  it('builds a component whose setup runs nothing as only its clone', async () => {
    // As the command line and the Bun plugin check (compiler `core/emit/dom.ts`, `inert`): no
    // build frame before it.
    write('inert/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('inert/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('inert/src/App.tsx', `export function Logo() { return <svg viewBox="0 0 2 2"><path d="M0 0h2" /></svg>; }
export function App() { let n = 0; return <main><button onClick={() => n++}>{n}</button><Logo /></main>; }\n`);
    const app = join(root, 'inert');
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const code = readdirSync(assets).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(assets, file), 'utf8')).join('\n');
    const setup = setupBeforeClone(code, '0 0 2 2');
    expect(setup).toBeDefined();
    expect(setup).not.toContain('.enter(');
  }, 60_000);

  it('shows lazy pages side by side through one call, a row each', async () => {
    // As the command line and the Bun plugin check (compiler `core/emit/route-runs.ts`): a row,
    // which minifying keeps, pairs each route's region with its page's key.
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('run/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('run/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) write(`run/src/${name}.tsx`, `export function ${name}() { return <h1>${name}Marker</h1>; }\n`);
    write('run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" />`).join('')}</main>; }\n`);
    const app = join(root, 'run');
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(assets, file), 'utf8'));
    // A minifier may quote with any of the three.
    expect(scripts.some((code) => /\[(["'`])[^"'`]*#route:App\/Page1:%2Fpage1\1,\s*(["'`])[^"'`]*#Page1\2\]/.test(code))).toBe(true);
    // Each page still loads with its route.
    expect(scripts.filter((code) => code.includes('Page1Marker'))).toHaveLength(1);
    expect(scripts.some((code) => code.includes('Page1Marker') && code.includes('Page2Marker'))).toBe(false);
  }, 60_000);

  it('keeps the imports and images of pages side by side', async () => {
    // Review 2026-12-04: rows held these literals (`import(_row[2])`), which Vite could not follow,
    // so the data modules and the images went missing (compiler `core/emit/route-runs.ts`).
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('assets-run/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('assets-run/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) {
      write(`assets-run/src/${name}.tsx`, `export function ${name}(props) { return <img src={props.image} />; }\n`);
      write(`assets-run/src/data-${name}.ts`, `export const data = '${name}DataMarker';\n`);
      write(`assets-run/src/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg"><title>${name}SvgMarker</title><rect width="4096" height="4096"/></svg>`);
    }
    write('assets-run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" load={() => import('./data-${name}')} image={new URL('./${name}.svg', import.meta.url).href} />`).join('')}</main>; }\n`);
    const app = join(root, 'assets-run');
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const files = readdirSync(assets);
    const text = files.map((file) => readFileSync(join(assets, file), 'utf8')).join('\n');
    for (const name of names) {
      expect(text).toContain(`${name}DataMarker`);
      expect(text).toContain(`${name}SvgMarker`);
    }
  }, 60_000);

  it("counts a CDN-served page's scripts, and what it awaits while it starts, in the first page", async () => {
    write('cdn/index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('cdn/src/main.ts', `const { table } = await import('./table');\nconsole.log(table.length);\n`);
    write('cdn/src/table.ts', `export const table = ${JSON.stringify(Array.from({ length: 400 }, (_, index) => `TableMarker-${index}`))};\n`);
    const app = join(root, 'cdn');
    await build({
      root: app, configFile: false, logLevel: 'silent', base: 'https://cdn.example.com/app/',
      plugins: [auwla({ clientEntry: 'src/main.ts' })],
    });

    const report = JSON.parse(readFileSync(join(app, '.auwla', 'build-report.json'), 'utf8'));
    const files = readdirSync(join(app, 'dist', 'assets'));
    const tableChunk = files.find((file) => readFileSync(join(app, 'dist', 'assets', file), 'utf8').includes('TableMarker-399'))!;
    expect(report.initial.files).toContain(`assets/${tableChunk}`);
    expect(report.initial.js.bytes).toBeGreaterThan(statSync(join(app, 'dist', 'assets', tableChunk)).size);
  }, 60_000);

  it('builds a page that cannot change as HTML, with its stylesheets and no script', async () => {
    write('static/index.html', '<!doctype html><html><head><title>static</title></head><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('static/src/main.ts', `import './base.css';\nimport { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('static/src/base.css', 'body { margin: 0; }\n');
    write('static/src/Page.tsx', `export function Page() { return <main><h1>Static</h1></main>; }\n`);
    const app = join(root, 'static');
    await build(viteConfig(app));

    const page = readFileSync(join(app, 'dist', 'index.html'), 'utf8');
    expect(page).toContain('<div id="root"><main><h1>Static</h1></main></div>');
    expect(page).not.toContain('<script');
    // Vite processed the linked stylesheet into a built file.
    expect(page).toMatch(/<link rel="stylesheet"[^>]*href="\/assets\/[^"]+\.css"/);
    expect(readdirSync(join(app, 'dist', 'assets')).filter((name) => name.endsWith('.js'))).toEqual([]);
  });

  it.skipIf(shortName(root) === null)('compiles an app whose entry is given by its Windows short name', async () => {
    const app = clientApp('short');
    const short = shortName(app)!;
    expect(short).not.toBe(app);
    const result = await build({
      ...viteConfig(app),
      build: { write: false, rolldownOptions: { input: join(short, 'src', 'main.ts') } },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((item) => 'output' in item ? item.output : [])
      .flatMap((output) => output.type === 'chunk' ? [output.code] : [])
      .join('\n');
    // Compiled, not left to Vite's JSX transform, which would import a React runtime.
    expect(code).toContain('Count');
    expect(code).not.toContain('jsx');
  });

  it('serves compiled modules in dev, and an edit sends an update, not a reload', async () => {
    const app = clientApp('dev');
    server = await createServer({ ...viteConfig(app), server: { middlewareMode: true } });
    const transformed = await server.environments.client.transformRequest('/src/App.tsx');
    expect(transformed?.code).toContain('import.meta.hot.accept');
    expect(transformed?.code).not.toContain('<button');
    expect(transformed?.map).toBeTruthy();

    await server.environments.client.transformRequest('/src/main.ts');
    await server.environments.client.transformRequest('/src/label.ts');
    const send = vi.spyOn(server.environments.client.hot, 'send').mockImplementation(() => {});
    type Payload = { type: string; updates?: { path: string; acceptedPath: string }[] };
    const payloads = () => send.mock.calls.map(([payload]) => payload as Payload);
    const accepted = () => payloads().flatMap((payload) => payload.updates ?? []).map((update) => update.acceptedPath);

    // A component module accepts its own update.
    write('dev/src/App.tsx', readFileSync(join(app, 'src/App.tsx'), 'utf8').replace('{label} {count}', '{label}: {count}'));
    await waitFor(() => expect(accepted()).toContain('/src/App.tsx'), { timeout: 15_000 });
    expect(payloads().some((payload) => payload.type === 'full-reload')).toBe(false);

    // A helper's update reaches the component importing it, which accepts it.
    send.mockClear();
    write('dev/src/label.ts', readFileSync(join(app, 'src/label.ts'), 'utf8').replace("'Count'", "'Clicks'"));
    await waitFor(() => expect(accepted()).toContain('/src/App.tsx'), { timeout: 15_000 });
    expect(payloads().some((payload) => payload.type === 'full-reload')).toBe(false);

    // The entry mounts the app, so an edit to it reloads the page.
    send.mockClear();
    write('dev/src/main.ts', `${readFileSync(join(app, 'src/main.ts'), 'utf8')}console.log('edited');\n`);
    await waitFor(() => expect(payloads().some((payload) => payload.type === 'full-reload')).toBe(true), { timeout: 15_000 });
  }, 60_000);

  it('reports a compile error with its place, and the fix sends an update', async () => {
    const app = clientApp('broken');
    server = await createServer({ ...viteConfig(app), server: { middlewareMode: true } });
    await server.environments.client.transformRequest('/src/App.tsx');
    const send = vi.spyOn(server.environments.client.hot, 'send').mockImplementation(() => {});
    const good = readFileSync(join(app, 'src/App.tsx'), 'utf8');

    // An unclosed expression container is a syntax error.
    write('broken/src/App.tsx', good.replace('{label} {count}', '{label} {</'));
    await waitFor(() => {
      const error = send.mock.calls.map(([payload]) => payload as { type: string; err?: { message: string; stack: string; loc?: { line: number } } })
        .find((payload) => payload.type === 'error');
      expect(error?.err?.loc?.line).toBeGreaterThan(0);
      // The mistake is the author's: no frame of the plugin's own code follows it.
      expect(error?.err?.stack).not.toMatch(/\n\s*at /);
    }, { timeout: 15_000 });

    // The watcher reports two writes within about ten milliseconds as one, and a person isn't that fast.
    await Bun.sleep(100);
    send.mockClear();
    write('broken/src/App.tsx', good);
    await waitFor(() => {
      expect(send.mock.calls.some(([payload]) => (payload as { type: string }).type === 'update')).toBe(true);
    }, { timeout: 15_000 });
  }, 30_000);

  it('renders the page in development, and renders an edit on the next request', async () => {
    write('live/index.html', '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('live/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('live/src/Page.tsx', `export function Page() { return <main><h1>Live</h1></main>; }`);
    write('live/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.get('/health', () => ({ ok: true }));\napp.ssr(Page);\nexport default app;\n`);
    write('live/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    write('live/server/functions/time.ts', `import { define } from '../define';\nexport const getAnswer = define.function({ async get() { return 42; } });\n`);
    const app = join(root, 'live');

    nativeServer = await createDevServer({
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const origin = nativeServer.origin;
    expect(await (await fetch(`${origin}/health`)).json()).toEqual({ ok: true });
    expect(await (await fetch(`${origin}/_fn/time/getAnswer`)).json()).toBe(42);
    const page = await (await fetch(`${origin}/`)).text();
    expect(page).toContain('<h1>Live</h1>');
    // Vite's client, for hot updates.
    expect(page).toContain('/@vite/client');

    write('live/src/Page.tsx', `export function Page() { return <main><h1>Edited</h1></main>; }`);
    await waitFor(async () => {
      expect(await (await fetch(`${origin}/`)).text()).toContain('<h1>Edited</h1>');
    }, { timeout: 15_000 });

    // The page hears of an edit before the server's program is compiled, so a request made at
    // that moment waits for it: never the page or the answer from before the edit.
    const { hot } = nativeServer.vite.environments.client;
    const send = hot.send.bind(hot) as (payload: { type: string }) => void;
    const heard = Promise.withResolvers<[string, string]>();
    vi.spyOn(hot, 'send').mockImplementation(((payload: { type: string }) => {
      send(payload);
      if (payload.type !== 'update') return;
      const text = async (path: string): Promise<string> => (await fetch(origin + path)).text();
      Promise.all([text('/'), text('/src/Page.tsx')]).then(heard.resolve, heard.reject);
    }) as typeof hot.send);
    await Bun.sleep(100);
    write('live/src/Page.tsx', `export function Page() { return <main><h1>Again</h1></main>; }`);
    const [document, module] = await heard.promise;
    expect(document).toContain('<h1>Again</h1>');
    expect(module).toContain('Again');
  }, 60_000);

  it('sends a page\'s <head> tags in its HTML, keeping the template\'s title for the browser', async () => {
    write('headed/index.html', '<!doctype html><html><head><title>Site</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('headed/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('headed/src/Page.tsx', `export function Page() { const name = 'Pricing'; return <main><head><title>{name + ' · Site'}</title><meta name="description" content="Plans" /></head><h1>{name}</h1></main>; }`);
    write('headed/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('headed/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);

    nativeServer = await createDevServer({
      root: join(root, 'headed'),
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const page = await (await fetch(`${nativeServer.origin}/`)).text();
    const head = page.slice(0, page.indexOf('</head>'));

    expect(head).toContain('<title data-aw-head>Pricing · Site</title>');
    expect(head).toContain('<meta name="description" content="Plans" data-aw-head>');
    expect(head.match(/<title\b/gi)).toHaveLength(1);
    expect(head).toContain('<script type="application/json" data-aw-head-original>');
    // Nothing is left where <head> was written in the page.
    expect(page).toContain('<h1>Pricing</h1>');
    expect(page.slice(page.indexOf('</head>'))).not.toContain('<title');
  }, 60_000);

  it('starts while a page fails to compile, shows the error, and renders the page once it is fixed', async () => {
    write('starts-broken/index.html', '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('starts-broken/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('starts-broken/src/Page.tsx', `export function Page() { return <main><h1>{</h1></main>; }`);
    write('starts-broken/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('starts-broken/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);

    nativeServer = await createDevServer({
      root: join(root, 'starts-broken'),
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const page = () => fetch(`${nativeServer!.origin}/`, { headers: { accept: 'text/html' } });
    const broken = await page();
    expect(broken.status).toBe(500);
    const overlay = await broken.text();
    expect(overlay).toContain('Development error');
    // The overlay shows the author's file and its code frame, not the module runner's stack.
    expect(overlay).toContain('Page.tsx');
    expect(overlay).not.toContain('module-runner');

    write('starts-broken/src/Page.tsx', `export function Page() { return <main><h1>Fixed</h1></main>; }`);
    await waitFor(async () => {
      expect(await (await page()).text()).toContain('<h1>Fixed</h1>');
    }, { timeout: 15_000 });
  }, 60_000);

  it('builds a server that renders its page, serves its files and answers its server functions', async () => {
    write('full/index.html', '<!doctype html><html><head><title>full</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('full/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('full/src/Page.tsx', `export function Page() { return <main><h1>Built</h1></main>; }`);
    write('full/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('full/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    write('full/server/functions/time.ts', `import { define } from '../define';\nexport const getAnswer = define.function({ async get() { return 42; } });\n`);
    const app = join(root, 'full');

    const builder = await createBuilder({
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
    });
    await builder.buildApp();
    expect(existsSync(join(app, 'dist', 'client', 'index.html'))).toBe(true);
    // TypeScript's types for `#server-functions`.
    expect(readFileSync(join(app, '.auwla', 'server-functions.d.ts'), 'utf8')).toContain('getAnswer');

    const { default: host } = await import(pathToFileURL(join(app, 'dist', 'server.js')).href);
    const html = await (await host.fetch(new Request('http://localhost/'))).text();
    expect(html).toContain('<h1>Built</h1>');
    const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
    expect(script).toBeDefined();
    const asset = await host.fetch(new Request(new URL(script!, 'http://localhost/')));
    expect(asset.status).toBe(200);
    expect(await asset.text()).toContain('hydrat');

    const answer = await host.fetch(new Request('http://localhost/_fn/time/getAnswer'));
    expect(await answer.json()).toBe(42);
  }, 60_000);

  it('links a lazy route\'s styles in the head of a page the server renders', async () => {
    write('styled/index.html', '<!doctype html><html><head><title>styled</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('styled/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('styled/src/App.tsx', `import { Profile } from './Profile';
import { SignIn } from './SignIn';
const Mine = ({ user }) => user === null ? <SignIn /> : <Profile />;
export function App() {
  return <main><p route="/">Home</p><Profile route="/profile" /><Mine route="/mine" user={null} /></main>;
}
`);
    write('styled/src/SignIn.tsx', `import './sign-in.css';\nexport function SignIn() { return <h2 class="sign-in">Sign in</h2>; }\n`);
    write('styled/src/sign-in.css', '.sign-in { color: teal; }\n');
    // Imported only for its route, so the browser loads it, and its stylesheet, with the route.
    write('styled/src/Profile.tsx', `import './profile.css';\nexport function Profile() { return <h2 class="profile">Profile</h2>; }\n`);
    write('styled/src/profile.css', '.profile { color: rebeccapurple; }\n');
    write('styled/server.ts', `import { serve } from '@auwla/server';\nimport { App } from './src/App';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(App);\nexport default app;\n`);
    write('styled/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    const app = join(root, 'styled');

    const builder = await createBuilder({
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
    });
    await builder.buildApp();
    const { default: host } = await import(pathToFileURL(join(app, 'dist', 'server.js')).href);

    // The route's chunk has its own stylesheet, which the entry's page does not link.
    const assets = join(app, 'dist', 'client', 'assets');
    const css = readdirSync(assets).filter((file) => file.endsWith('.css'));
    // Minified, so found by its selector (the color becomes `#639`).
    const own = css.find((file) => readFileSync(join(assets, file), 'utf8').includes('.profile'));
    expect(own).toBeDefined();
    expect(readFileSync(join(app, 'dist', 'client', 'index.html'), 'utf8')).not.toContain(own!);

    // The page for its route links it before the head closes, so it shows styled at once.
    const profile = await (await host.fetch(new Request('http://localhost/profile'))).text();
    expect(profile).toContain('<h2 class="profile">Profile</h2>');
    const head = profile.slice(0, profile.indexOf('</head>'));
    expect(head).toContain(`<link rel="stylesheet" href="/assets/${own!}">`);
    // And preloads the route's own chunk, which the browser would find only after running the
    // page's script. The script itself is linked once.
    const chunk = readdirSync(assets).find((file) => /^Profile-.*\.js$/.test(file))!;
    expect(head).toContain(`<link rel="modulepreload" crossorigin href="/assets/${chunk}">`);
    const entry = /<script type="module" crossorigin src="([^"]+)"/.exec(head)![1]!;
    expect(head.split(entry)).toHaveLength(2);

    // A route that chooses between two pages has the files of both, each in a chunk of its own.
    const signInStyle = css.find((file) => readFileSync(join(assets, file), 'utf8').includes('.sign-in'))!;
    const signInChunk = readdirSync(assets).find((file) => /^SignIn-.*\.js$/.test(file))!;
    const mine = await (await host.fetch(new Request('http://localhost/mine'))).text();
    expect(mine).toContain('<h2 class="sign-in">Sign in</h2>');
    for (const file of [own!, chunk, signInStyle, signInChunk]) expect(mine).toContain(`href="/assets/${file}"`);
    expect(profile).not.toContain(signInChunk);

    // Another route's page does not.
    const home = await (await host.fetch(new Request('http://localhost/'))).text();
    expect(home).toContain('Home');
    expect(home).not.toContain(own!);
    expect(home).not.toContain(chunk);
  }, 60_000);

  it("links every stylesheet a module's page loaded when two route pages share it, but only its own page's code", async () => {
    write('shared-pages/index.html', '<!doctype html><html><head><title>pages</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('shared-pages/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('shared-pages/src/App.tsx', `import { Profile, Settings } from './Pages';
export function App() {
  return <main><p route="/">Home</p><Profile route="/profile" /><Settings route="/settings" /></main>;
}
`);
    // One module, two pages, each showing a component with a stylesheet of its own. Each route's
    // copy of the module (`route-modules.ts`) brings only its page's code, but both stylesheets: a
    // global stylesheet styled both pages, whichever route a visitor opened first.
    write('shared-pages/src/Pages.tsx', `import { Card } from './Card';\nimport { Form } from './Form';
export function Profile() { return <section><Card /></section>; }
export function Settings() { return <section><Form /></section>; }
`);
    write('shared-pages/src/Card.tsx', `import './card.css';\nexport function Card() { return <h2 class="card">Card</h2>; }\n`);
    write('shared-pages/src/card.css', '.card { color: rebeccapurple; }\n');
    write('shared-pages/src/Form.tsx', `import './form.css';\nexport function Form() { return <form class="form">Form</form>; }\n`);
    write('shared-pages/src/form.css', '.form { color: teal; }\n');
    write('shared-pages/server.ts', `import { serve } from '@auwla/server';\nimport { App } from './src/App';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(App);\nexport default app;\n`);
    write('shared-pages/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    const app = join(root, 'shared-pages');
    await (await createBuilder({
      root: app, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
    })).buildApp();
    const { default: host } = await import(pathToFileURL(join(app, 'dist', 'server.js')).href);

    const assets = join(app, 'dist', 'client', 'assets');
    const linkedStyles = async (path: string) => {
      const page = await (await host.fetch(new Request(`http://localhost${path}`))).text();
      const head = page.slice(0, page.indexOf('</head>'));
      return [...head.matchAll(/<link rel="stylesheet" href="\/assets\/([^"]+\.css)">/g)]
        .map((match) => readFileSync(join(assets, match[1]!), 'utf8')).join('\n');
    };
    for (const path of ['/profile', '/settings']) {
      const styles = await linkedStyles(path);
      expect(styles).toContain('.card');
      expect(styles).toContain('.form');
    }
    // The profile's copy leaves the settings form's code out: neither holds nor imports it.
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js'));
    const profileChunk = scripts.find((file) => file.startsWith('Pages.aw-Profile'))!;
    const formChunk = scripts.find((file) => readFileSync(join(assets, file), 'utf8').includes('./src/Form.tsx#Form'))!;
    expect(profileChunk).toBeDefined();
    expect(formChunk).toBeDefined();
    expect(formChunk).not.toBe(profileChunk);
    expect(readFileSync(join(assets, profileChunk), 'utf8')).not.toContain(formChunk);
  }, 60_000);

  it.each(['file', 'virtual'] as const)('uses the %s stylesheet resolved from its original importer when a route is split', async (kind) => {
    const folder = `route-css-resolver-${kind}`;
    const app = join(root, folder);
    const themeId = '\0route-theme:';
    const themeFile = (file: string) => join(app, 'src', 'parts', file).replaceAll('\\', '/');
    write(`${folder}/index.html`, '<!doctype html><div id="root"></div><script type="module" src="/src/main.ts"></script>');
    write(`${folder}/src/main.ts`, `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);`);
    write(`${folder}/src/App.tsx`, `import { Profile, Settings } from './Pages';
export function App() {
  return <main><p route="/">Home</p><Profile route="/profile" /><Settings route="/settings" /></main>;
}`);
    write(`${folder}/src/Pages.tsx`, `import { Form } from './parts/Form';
export function Profile() { return <section>Profile</section>; }
export function Settings() { return <section><Form /></section>; }
`);
    write(`${folder}/src/parts/Form.tsx`, `import './theme.css';\nexport function Form() { return <form>Settings</form>; }`);
    write(`${folder}/src/parts/form-theme.css`, ':root { --form-theme: teal; }');
    write(`${folder}/src/parts/other-theme.css`, ':root { --other-theme: red; }');
    await build({
      root: app, configFile: false, logLevel: 'silent', build: { manifest: true },
      plugins: [
        auwla({ clientEntry: 'src/main.ts' }),
        {
          name: 'importer-theme',
          resolveId(specifier, importer) {
            if (!specifier.endsWith('/theme.css')) {
              return;
            }
            const file = importer?.endsWith('/Form.tsx') ? 'form-theme.css' : 'other-theme.css';
            return kind === 'file' ? themeFile(file) : themeId + file;
          },
          load(id) {
            if (id.startsWith(themeId)) {
              return readFileSync(themeFile(id.slice(themeId.length)), 'utf8');
            }
          },
        },
      ],
    });

    const dist = join(app, 'dist');
    const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8')) as Record<string, { css?: string[]; imports?: string[] }>;
    function linkedCss(key: string, seen = new Set<string>()): string[] {
      if (seen.has(key)) {
        return [];
      }
      seen.add(key);
      const chunk = manifest[key]!;
      const imported = chunk.imports?.flatMap((path) => linkedCss(path, seen)) ?? [];
      return [...(chunk.css ?? []), ...imported];
    }
    for (const page of ['Profile', 'Settings']) {
      const styles = linkedCss(`src/Pages.aw-${page}.tsx`).map((path) => readFileSync(join(dist, path), 'utf8')).join('\n');
      expect(styles).toContain('--form-theme');
      expect(styles).not.toContain('--other-theme');
    }
  }, 60_000);

  it.each([
    ['erase', {}, false],
    ['keep under `verbatimModuleSyntax`', { verbatimModuleSyntax: true }, true],
  ])('splits route pages that %s an import nothing reads, as the module unsplit would', async (_name, compilerOptions, runs) => {
    // Unsplit, TypeScript erases `./Init`'s import, which nothing reads, unless
    // `verbatimModuleSyntax` keeps it: each page's copy must leave the build the same choice.
    const folder = `unread-import-${runs ? 'kept' : 'erased'}`;
    write(`${folder}/index.html`, '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write(`${folder}/tsconfig.json`, JSON.stringify({ compilerOptions: { jsx: 'preserve', ...compilerOptions } }));
    write(`${folder}/src/main.ts`, `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write(`${folder}/src/App.tsx`, `import { Profile, Settings } from './Pages';
export function App() {
  return <main><p route="/">Home</p><Profile route="/profile" /><Settings route="/settings" /></main>;
}
`);
    // The module's own import of `./Init`, and `./Form`'s of `./Prepare`, which the profile's copy
    // leaves out with the form. `./Again` is imported with a name nothing reads, then without
    // names, so it runs whatever the settings.
    write(`${folder}/src/Pages.tsx`, `import { started } from './Init';
import { Form } from './Form';
import { Badge } from './Badge';
import { unused } from './Again';
import './Again';
export function Profile() { return <section>Profile</section>; }
export function Settings() { return <section><Form /><Badge /></section>; }
`);
    write(`${folder}/src/Init.tsx`, `(globalThis as { marks?: string[] }).marks = ['init-ran'];\nexport const started = true;\n`);
    write(`${folder}/src/Again.tsx`, `(globalThis as { marks?: string[] }).marks?.push('again-ran');\nexport const unused = true;\n`);
    write(`${folder}/src/Form.tsx`, `import { ready } from './Prepare';\nexport function Form() { return <form>Form</form>; }\n`);
    write(`${folder}/src/Prepare.tsx`, `(globalThis as { marks?: string[] }).marks?.push('prepare-ran');\nexport const ready = true;\n`);
    // A resolver answering by the importing file: from `Badge.tsx`, `./review-relative` is the badge's.
    write(`${folder}/src/Badge.tsx`, `import './review-relative';\nexport function Badge() { return <b>Badge</b>; }\n`);
    const byImporter = {
      name: 'review-relative',
      resolveId(id: string, importer?: string) {
        return id === './review-relative' ? `\0review-${importer?.endsWith('Badge.tsx') ? 'form' : 'other'}` : null;
      },
      load(id: string) {
        return id.startsWith('\0review-') ? `globalThis.marks?.push('${id.slice(1)}-ran');\n` : null;
      },
    };
    const app = join(root, folder);
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [byImporter, auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js'));
    // A chunk's code with the code of every chunk it imports.
    const loaded = (file: string, seen = new Set<string>()): string => {
      if (seen.has(file)) return '';
      seen.add(file);
      const code = readFileSync(join(assets, file), 'utf8');
      const imported = [...code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map((match) => match[1]!);
      return code + imported.map((name) => loaded(name, seen)).join('\n');
    };
    for (const page of ['Pages.aw-Profile', 'Pages.aw-Settings']) {
      const chunk = scripts.find((file) => file.startsWith(page));
      expect(chunk).toBeDefined();
      const code = loaded(chunk!);
      // Each runs before each page exactly when it ran before either unsplit.
      expect([page, code.includes('init-ran'), code.includes('prepare-ran')]).toEqual([page, runs, runs]);
      expect([page, code.includes('again-ran'), code.includes('review-form-ran'), code.includes('review-other-ran')]).toEqual([page, true, true, false]);
    }
  }, 60_000);

  it("makes what a component makes as it loads on a route that doesn't show it, without its code", async () => {
    // `Price` makes a formatter at its top level. The board doesn't show it, but the module made
    // the formatter before either page rendered: the board's copy loads the component's load twin.
    const folder = 'load-twin';
    write(`${folder}/index.html`, '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>');
    write(`${folder}/src/main.ts`, `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write(`${folder}/src/App.tsx`, `import { Board, Editor } from './Pages';
export function App() {
  return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>;
}
`);
    write(`${folder}/src/Pages.tsx`, `import { Price } from './Price';
export function Board() { return <section>Board</section>; }
export function Editor() { return <section><Price value={2} /></section>; }
`);
    write(`${folder}/src/Price.tsx`, `const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
export function Price(props: { value: number }) { return <b>PriceMarker {money.format(props.value)}</b>; }
`);
    const app = join(root, folder);
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [auwla({ clientEntry: 'src/main.ts' })] });

    const assets = join(app, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js'));
    const loaded = (file: string, seen = new Set<string>()): string => {
      if (seen.has(file)) return '';
      seen.add(file);
      const code = readFileSync(join(assets, file), 'utf8');
      const imported = [...code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map((match) => match[1]!);
      return code + imported.map((name) => loaded(name, seen)).join('\n');
    };
    const board = loaded(scripts.find((file) => file.startsWith('Pages.aw-Board'))!);
    const editor = loaded(scripts.find((file) => file.startsWith('Pages.aw-Editor'))!);
    expect([board.includes('Intl.NumberFormat'), board.includes('PriceMarker')]).toEqual([true, false]);
    expect([editor.includes('Intl.NumberFormat'), editor.includes('PriceMarker')]).toEqual([true, true]);
    // Printed once, in a chunk both pages load, so it runs once whichever page opens first.
    const all = scripts.map((file) => readFileSync(join(assets, file), 'utf8')).join('\n');
    expect(all.match(/Intl\.NumberFormat/g)).toHaveLength(1);
  }, 60_000);

  it('links only the matched route\'s styles in a page rendered in development, as after a build', async () => {
    write('dev-styled/index.html', '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('dev-styled/src/main.ts', `import './base.css';\nimport { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('dev-styled/src/App.tsx', `import { Home } from './Home';
import { Detail } from './Detail';
export function App() {
  return <main><Home route="/" /><Detail route="/detail" /></main>;
}
`);
    write('dev-styled/src/Home.tsx', `import './home.css';\nexport function Home() { return <p>Home</p>; }\n`);
    write('dev-styled/src/Detail.tsx', `import './detail.css';\nexport function Detail() { return <p>Detail</p>; }\n`);
    write('dev-styled/src/base.css', 'main { color: black; }\n');
    // Both color the same element: a page showing the other route's stylesheet would show it wrong.
    write('dev-styled/src/home.css', 'p { color: blue; }\n');
    write('dev-styled/src/detail.css', 'p { color: red; }\n');
    write('dev-styled/server.ts', `import { serve } from '@auwla/server';\nimport { App } from './src/App';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(App);\nexport default app;\n`);
    write('dev-styled/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);

    nativeServer = await createDevServer({
      root: join(root, 'dev-styled'),
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const head = async (path: string) => {
      const page = await (await fetch(`${nativeServer!.origin}${path}`)).text();
      return page.slice(0, page.indexOf('</head>'));
    };

    const home = await head('/');
    expect(home).toContain('/src/base.css');
    expect(home).toContain('/src/home.css');
    expect(home).not.toContain('/src/detail.css');
    const detail = await head('/detail');
    expect(detail).toContain('/src/base.css');
    expect(detail).toContain('/src/detail.css');
    expect(detail).not.toContain('/src/home.css');
  }, 60_000);

  it('builds a server-backed $routed page: rendered with its value, prepared on request, kept out of the client', async () => {
    write('routed/index.html', '<!doctype html><html><head></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
    write('routed/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('routed/src/App.tsx', `import { Person } from './Person';
export function App() {
  return <main><a class="home" route-to="/">Home</a><p route="/">Everyone</p><Person route="/people/:id" /></main>;
}
`);
    // Reading server-only code makes the preparation server-backed (\`wiki/compiler/routes.md\`).
    write('routed/src/Person.tsx', `import { findPerson } from '#server/people';
export function Person() {
  const person = $routed(({ params }) => findPerson(params.id));
  return <article>{person === null ? <p>Nobody</p> : <h2>{person.name}, {person.role}</h2>}</article>;
}
`);
    write('routed/server/people.ts', `const people = [{ id: '1', name: 'Ada', role: 'Engineer-only-on-the-server' }];
export function findPerson(id: string) { return people.find((person) => person.id === id) ?? null; }
`);
    write('routed/server.ts', `import { serve } from '@auwla/server';\nimport { App } from './src/App';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(App);\nexport default app;\n`);
    write('routed/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    const app = join(root, 'routed');

    const builder = await createBuilder({
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
    });
    await builder.buildApp();
    const { default: host } = await import(pathToFileURL(join(app, 'dist', 'server.js')).href);

    // Rendered on the server with the prepared value, which travels with the page.
    const html = await (await host.fetch(new Request('http://localhost/people/1'))).text();
    expect(html).toContain('<h2>Ada, Engineer-only-on-the-server</h2>');

    // The endpoint a client navigation asks.
    const prepared = await host.fetch(new Request('http://localhost/_aw/routed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: './src/Person.tsx#routed:Person:0', href: '/people/1', params: { id: '1' }, state: {} }),
    }));
    expect(prepared.status).toBe(200);
    expect(JSON.stringify(await prepared.json())).toContain('Ada');

    // The client asks for it instead: the server-only module never ships.
    const assets = join(app, 'dist', 'client', 'assets');
    const client = readdirSync(assets).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(assets, file), 'utf8')).join('\n');
    expect(client).toContain('/_aw/routed');
    expect(client).not.toContain('Engineer-only-on-the-server');
  }, 60_000);
});

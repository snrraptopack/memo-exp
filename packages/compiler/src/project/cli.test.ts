import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { setupBeforeClone } from '../../../../test-support/built';
import { parseArguments, run } from './cli';

// Inside the package (not `src/`), so a build finds the workspace's packages as an app finds its own.
const root = mkdtempSync(join(import.meta.dir, '../../.cli-test-'));
/** Workers started by a test, stopped before their files are removed (workerd holds them open). */
const running: Miniflare[] = [];
afterAll(async () => {
  for (const worker of running) await worker.dispose();
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
}

/**
 * Serves a built Vercel Function as Vercel's Node launcher does (`launcherType: 'Nodejs'`), in a
 * process of `executable` (`node`, or Bun), with Vercel's request context. The Function exports a
 * handler, or, when it takes upgrades, the server it started (`adapters/src/vercel.ts`), which
 * requests are forwarded to. `/__kept` answers how many promises the Function gave `waitUntil`,
 * once they settle; `/__deadline` sets the request's deadline 5.25 s ahead, so a live stream ends
 * before it.
 */
const FUNCTION_RUNNER = `
import { createServer, request as forward } from 'node:http';
import { pathToFileURL } from 'node:url';
const kept = [];
let deadline;
globalThis[Symbol.for('@vercel/request-context')] = { get: () => ({ deadline, waitUntil: (work) => { kept.push(work); } }) };
const { default: exported } = await import(pathToFileURL(process.argv[2]).href);

async function portOf(started) {
  if (typeof started.port === 'number') return started.port;
  if (!started.listening) await new Promise((ready) => started.once('listening', ready));
  return started.address().port;
}
const target = typeof exported === 'function' ? undefined : await portOf(exported);
function send(request, response) {
  if (target === undefined) return exported(request, response);
  const outgoing = forward({ host: '127.0.0.1', port: target, path: request.url, method: request.method, headers: request.headers }, (answer) => {
    response.writeHead(answer.statusCode, answer.headers);
    answer.pipe(response);
  });
  request.pipe(outgoing);
}

const server = createServer((request, response) => {
  if (request.url === '/__kept') { Promise.all(kept).then(() => response.end(String(kept.length))); return; }
  if (request.url === '/__deadline') { deadline = Date.now() + 5250; response.end(); return; }
  send(request, response);
});
server.listen(0, '127.0.0.1', () => console.log('listening ' + server.address().port));
`;

async function startFunction(executable: string, handler: string): Promise<{ origin: string; stop(): Promise<void> }> {
  write('function-runner.mjs', FUNCTION_RUNNER);
  const child = Bun.spawn([executable, join(root, 'function-runner.mjs'), handler], { stdout: 'pipe', stderr: 'inherit' });
  const reader = child.stdout.getReader();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`The Function exited before it listened: ${text}`);
    text += new TextDecoder().decode(value);
    const port = /listening (\d+)/.exec(text)?.[1];
    if (port !== undefined) {
      reader.releaseLock();
      return {
        origin: `http://127.0.0.1:${port}`,
        async stop() {
          child.kill();
          await child.exited;
        },
      };
    }
  }
}

write('src/App.tsx', 'export function App() { return <p>hi</p>; }');
write('src/Broken.tsx', 'export function Broken() { return <p>{</p>; }');

describe('the command line', () => {
  it('reads its commands and options', () => {
    expect(parseArguments(['check', 'src/App.tsx'], root)).toMatchObject({ name: 'check', client: './src/App.tsx', root });
    expect(parseArguments(['build', 'src/App.tsx', '--out', 'out', '--minify'], root))
      .toMatchObject({ name: 'build', out: join(root, 'out'), minify: true });
    expect(parseArguments(['build', 'src/main.ts', '--server', 'server.ts', '--server-folder', 'server'], root))
      .toMatchObject({ server: { entry: './server.ts', folder: './server' } });
    expect(parseArguments(['build'], root)).toContain('usage');
    expect(parseArguments(['build', 'src/App.tsx', '--wat'], root)).toContain('unknown or incomplete option: --wat');
    expect(parseArguments(['build', 'src/App.tsx', '--server-folder', 'server'], root)).toContain('--server-folder needs --server');
    expect(parseArguments(['build', 'src/App.tsx', '--budget-initial', '40 kB', '--budget-route', '60000'], root))
      .toMatchObject({ budget: { initial: '40 kB', route: '60000' } });
    expect(parseArguments(['build', 'src/App.tsx', '--budget-initial', '40k'], root)).toContain('--budget-initial is a size');
  });

  it('checks an application, reporting the first error with its module', async () => {
    const lines: string[] = [];
    expect(await run(parseArguments(['check', 'src/App.tsx'], root) as never, (line) => lines.push(line))).toBe(0);
    expect(lines).toEqual(['ok: client, 1 modules compiled']);

    lines.length = 0;
    expect(await run(parseArguments(['check', 'src/Broken.tsx'], root) as never, (line) => lines.push(line))).toBe(1);
    expect(lines.join('\n')).toContain('Broken.tsx');
  });

  it('prints what a server render would fail on, and still checks the application', async () => {
    write('wide/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('wide/src/Page.tsx', 'export function Page() {\n  return <p>{window.innerWidth}</p>;\n}\n');
    write('wide/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('wide/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    const lines: string[] = [];
    const command = parseArguments(['check', 'src/main.ts', '--server', 'server.ts', '--server-folder', 'server'], join(root, 'wide'));
    expect(await run(command as never, (line) => lines.push(line))).toBe(0);
    const warnings = lines.filter((line) => line.startsWith('auwla: warning:'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('`window` is read while Page renders');
    expect(warnings[0]!.split('\n')[0]).toEndWith('(./src/Page.tsx:2:14)');
    expect(warnings[0]).toContain('  2 | return <p>{window.innerWidth}</p>;');
    expect(warnings[0]).toEndWith('[AW-W001] docs-next/reference/errors.md#aw-w001');
  });

  it('builds a client into its output folder, with source maps', async () => {
    const command = parseArguments(['build', 'src/App.tsx', '--out', 'dist'], root);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);
    expect(existsSync(join(root, 'dist', 'App.js'))).toBe(true);
    expect(readdirSync(join(root, 'dist')).some((name) => name.endsWith('.map'))).toBe(true);
    // The markup compiled to a template, with the runtime bundled in.
    const bundle = await Bun.file(join(root, 'dist', 'App.js')).text();
    expect(bundle).toContain('_template');
    expect(bundle).toContain('runtime/dist/markup.js');
  });

  it('builds a page that cannot change as HTML, with its stylesheet and no script', async () => {
    write('static/index.html', '<!doctype html><html><head><title>static</title></head><body><div id="root"></div><script type="module" src="./src/main.ts"></script></body></html>');
    write('static/src/main.ts', `import './base.css';\nimport { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('static/src/base.css', 'body { margin: 0; }\n');
    write('static/src/Page.tsx', 'export function Page() { return <main><h1>Static</h1></main>; }\n');
    const app = join(root, 'static');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line))).toBe(0);

    const page = await Bun.file(join(app, 'dist', 'index.html')).text();
    expect(page).toContain('<div id="root"><main><h1>Static</h1></main></div>');
    expect(page).not.toContain('<script');
    expect(page).toMatch(/<link rel="stylesheet"[^>]*href="[^"]+\.css"/);
    expect(readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js'))).toEqual([]);
    // The report counts what the page loads: its stylesheet, and no script.
    expect(lines).toContainEqual(expect.stringMatching(/^ {2}first page {2}0 B in 0 scripts, CSS \d+ B$/));
  });

  it('builds a component imported only for its route as a chunk of its own', async () => {
    write('lazy/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('lazy/src/App.tsx', `import { Profile } from './pages/Profile';\nexport function App() { return <main><p route="/">Home</p><Profile route="/profile" /></main>; }\n`);
    write('lazy/src/pages/Profile.tsx', `export function Profile() { return <h1>ProfilePageMarker</h1>; }\n`);
    const app = join(root, 'lazy');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line))).toBe(0);

    const scripts = readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js'));
    const texts = await Promise.all(scripts.map((name) => Bun.file(join(app, 'dist', name)).text()));
    const entry = texts[scripts.indexOf('main.js')]!;
    // The page's own script loads the route's chunk when the route is chosen, not with itself.
    expect(scripts.length).toBeGreaterThan(1);
    expect(entry).not.toContain('ProfilePageMarker');
    expect(texts.some((text) => text.includes('ProfilePageMarker'))).toBe(true);

    // The report: the home page loads nothing more, the profile its chunk, read from Bun's output.
    expect(lines).toContainEqual(expect.stringMatching(/^ {2}\/ {9}[\d.]+ kB \(nothing more\)$/));
    expect(lines).toContainEqual(expect.stringMatching(/^ {2}\/profile {2}[\d.]+ kB \(\+\d+ B\)$/));
    const report = JSON.parse(readFileSync(join(app, '.auwla', 'build-report.json'), 'utf8'));
    // `main.js` with the chunk it shares with the route's, not the route's own.
    const profileChunk = scripts.find((_name, index) => texts[index]!.includes('ProfilePageMarker'))!;
    expect(report.initial.files).toContain('main.js');
    expect(report.initial.files).not.toContain(profileChunk);
    expect(report.routes.find((route: { pattern: string }) => route.pattern === '/profile').adds.files).toEqual([profileChunk]);
    expect(report.packages.map((entry: { name: string }) => entry.name)).toContain('@auwla/runtime');
    expect(report.emitted.modules.find((module: { path: string }) => module.path === './src/pages/Profile.tsx').shipped).toBeGreaterThan(0);

    // Over its budget, the build fails after its report.
    const strict = parseArguments(['build', 'src/main.ts', '--out', 'dist', '--budget-route', '1 kB'], app);
    if (typeof strict === 'string') throw new Error(strict);
    lines.length = 0;
    expect(await run(strict, (line) => lines.push(line))).toBe(1);
    expect(lines.join('\n')).toContain('The build loads more JavaScript than its budget allows: / loads');
    expect(lines.join('\n')).toContain('[AW-P007]');
  });

  it('gives each route page of one module a chunk of its own, and reports each', async () => {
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
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);

    const report = JSON.parse(readFileSync(join(app, '.auwla', 'build-report.json'), 'utf8'));
    const holds = (pattern: string, marker: string) => report.routes.find((route: { pattern: string }) => route.pattern === pattern).adds.files
      .some((file: string) => readFileSync(join(app, 'dist', file), 'utf8').includes(marker));
    expect(holds('/board', 'TableMarker')).toBe(true);
    expect(holds('/board', 'FormMarker')).toBe(false);
    expect(holds('/edit', 'FormMarker')).toBe(true);
    expect(holds('/edit', 'TableMarker')).toBe(false);
  });

  it("leaves out of a lazy route's chunk the exports its route doesn't load", async () => {
    // As `packages/vite/tests/next-plugin.test.ts` checks for Vite: the same compiler output,
    // so the tools don't drift (review 2026-12-03: `() => import(…)` kept them).
    write('detail/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('detail/src/App.tsx', `import { Detail } from './Detail';\nexport function App() { return <main><p route="/">Home</p><Detail route="/detail" /></main>; }\n`);
    write('detail/src/Detail.tsx', [
      `export function Detail() { return <section>DetailMarker</section>; }`,
      `export function unused() { return 'UnusedExportMarker'; }`,
    ].join('\n'));
    const app = join(root, 'detail');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);

    const texts = readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js')).map((name) => readFileSync(join(app, 'dist', name), 'utf8'));
    expect(texts.some((text) => text.includes('DetailMarker'))).toBe(true);
    expect(texts.some((text) => text.includes('UnusedExportMarker'))).toBe(false);
  });

  it('shows lazy pages side by side through one call, a row each', async () => {
    // As the Bun plugin and Vite check (`core/emit/route-runs.ts`): a row, which minifying keeps,
    // pairs each route's region with its page's key.
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('run/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) write(`run/src/${name}.tsx`, `export function ${name}() { return <h1>${name}Marker</h1>; }\n`);
    write('run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" />`).join('')}</main>; }\n`);
    const app = join(root, 'run');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);

    const texts = readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js')).map((name) => readFileSync(join(app, 'dist', name), 'utf8'));
    expect(texts.some((text) => /\[(["'`])[^"'`]*#route:App\/Page1:%2Fpage1\1,\s*(["'`])[^"'`]*#Page1\2\]/.test(text))).toBe(true);
    // Each page still loads with its route.
    expect(texts.filter((text) => text.includes('Page1Marker'))).toHaveLength(1);
    expect(texts.some((text) => text.includes('Page1Marker') && text.includes('Page2Marker'))).toBe(false);
  });

  it('builds a component whose setup runs nothing as only its clone', async () => {
    // As the Bun plugin and Vite check (`core/emit/dom.ts`, `inert`): no build frame before it.
    write('inert/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    write('inert/src/App.tsx', `export function Logo() { return <svg viewBox="0 0 2 2"><path d="M0 0h2" /></svg>; }
export function App() { let n = 0; return <main><button onClick={() => n++}>{n}</button><Logo /></main>; }\n`);
    const app = join(root, 'inert');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist', '--minify'], app);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);

    const code = readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js'))
      .map((name) => readFileSync(join(app, 'dist', name), 'utf8')).join('\n');
    const setup = setupBeforeClone(code, '0 0 2 2');
    expect(setup).toBeDefined();
    expect(setup).not.toContain('.enter(');
  });

  it('keeps the imports of pages side by side', async () => {
    // As the Bun plugin and Vite check. Review 2026-12-04: rows held these literals
    // (`import(_row[2])`), which a bundler cannot follow (`core/emit/route-runs.ts`).
    const names = ['Page0', 'Page1', 'Page2', 'Page3', 'Page4'];
    write('imports-run/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`);
    for (const name of names) {
      write(`imports-run/src/${name}.tsx`, `export function ${name}(props) { return <button onClick={props.load}>${name}</button>; }\n`);
      write(`imports-run/src/data-${name}.ts`, `export const data = '${name}DataMarker';\n`);
    }
    write('imports-run/src/App.tsx', `${names.map((name) => `import { ${name} } from './${name}';`).join('\n')}
export function App() { return <main>${names.map((name) => `<${name} route="/${name.toLowerCase()}" load={() => import('./data-${name}')} />`).join('')}</main>; }\n`);
    const app = join(root, 'imports-run');
    const command = parseArguments(['build', 'src/main.ts', '--out', 'dist'], app);
    if (typeof command === 'string') throw new Error(command);
    expect(await run(command, () => {})).toBe(0);

    const text = readdirSync(join(app, 'dist')).filter((name) => name.endsWith('.js')).map((name) => readFileSync(join(app, 'dist', name), 'utf8')).join('\n');
    for (const name of names) expect(text).toContain(`${name}DataMarker`);
  });

  it('builds a server that serves its page, its files and its server functions', async () => {
    write('full/index.html', '<!doctype html><html><head><title>full</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="./src/main.ts"></script></body></html>');
    write('full/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('full/src/Page.tsx', `export function Page() { return <main><h1>Built</h1></main>; }`);
    write('full/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('full/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    write('full/server/functions/time.ts', `import { define } from '../define';\nexport const getAnswer = define.function({ async get() { return 42; } });\n`);

    const full = join(root, 'full');
    const command = parseArguments(['build', 'src/main.ts', '--server', 'server.ts', '--server-folder', 'server'], full);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line))).toBe(0);
    expect(existsSync(join(full, 'dist', 'server.js'))).toBe(true);
    expect(existsSync(join(full, 'dist', 'client', 'index.html'))).toBe(true);

    const { default: app } = await import(pathToFileURL(join(full, 'dist', 'server.js')).href);
    const html = await (await app.fetch(new Request('http://localhost/'))).text();
    expect(html).toContain('<h1>Built</h1>');
    const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
    expect(script).toBeDefined();

    const asset = await app.fetch(new Request(new URL(script!, 'http://localhost/')));
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    // The browser's copy hydrates the server's markup.
    expect(await asset.text()).toContain('hydrat');

    const answer = await app.fetch(new Request('http://localhost/_fn/time/getAnswer'));
    expect(await answer.json()).toBe(42);
  });

  it.each([
    ['vercel-node', 'nodejs24.x'],
    ['vercel-bun', 'bun1.4.x'],
  ])('builds %s and publishes only the client assets as static files', async (runtime, version) => {
    write(`${runtime}/index.html`, '<!doctype html><html><head><title>Vercel</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="./src/main.ts"></script></body></html>');
    write(`${runtime}/src/main.ts`, `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write(`${runtime}/src/Page.tsx`, `export function Page() { return <main><h1>On Vercel</h1></main>; }`);
    write(`${runtime}/server.ts`, `
      import { after, serve } from '@auwla/server';
      import { Page } from './src/Page';
      import { define } from '#server/define';

      const app = serve({ define });
      let completed = false;
      app.get('/after', () => {
        after(() => { completed = true; });
        return new Response('queued');
      });
      app.get('/after-status', () => Response.json(completed));
      app.ssr(Page);
      export default app;
    `);
    write(`${runtime}/server/define.ts`, `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    write(`${runtime}/server/functions/time.ts`, `
      import { define } from '../define';
      export const getAnswer = define.function({
        live: () => ['answer'],
        async get() { return 42; },
      });
    `);

    const folder = join(root, runtime);
    const command = parseArguments(['build', 'src/main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', runtime], folder);
    if (typeof command === 'string') {
      throw new Error(command);
    }
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line)), lines.join('\n')).toBe(0);

    const output = join(folder, '.vercel', 'output');
    const config = JSON.parse(readFileSync(join(output, 'config.json'), 'utf8'));
    expect(config).toEqual({ version: 3, routes: [{ handle: 'filesystem' }, { src: '/.*', dest: '/ssr' }] });
    expect(existsSync(join(output, 'static', 'index.html'))).toBe(false);

    const fn = join(output, 'functions', 'ssr.func');
    const functionConfig = JSON.parse(readFileSync(join(fn, '.vc-config.json'), 'utf8'));
    expect(functionConfig).toEqual({
      runtime: version,
      launcherType: 'Nodejs',
      handler: 'index.mjs',
      maxDuration: 300,
      supportsResponseStreaming: true,
    });
    // The Function runs on its own runtime, as on Vercel: a Node bundle refuses to load in Bun.
    const served = await startFunction(runtime === 'vercel-node' ? 'node' : process.execPath, join(fn, functionConfig.handler));
    const origin = served.origin;

    await (async () => {
      const page = await fetch(`${origin}/`);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('<h1>On Vercel</h1>');
      const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
      expect(script).toBeDefined();
      const asset = new URL(script!, origin).pathname.slice(1);
      expect(readFileSync(join(output, 'static', asset), 'utf8')).toContain('hydrat');

      const answer = await fetch(`${origin}/_fn/time/getAnswer`);
      expect(await answer.json()).toBe(42);

      expect(await (await fetch(`${origin}/after`)).text()).toBe('queued');
      // What the Function gave `waitUntil`, once it settled.
      expect(await (await fetch(`${origin}/__kept`)).text()).toBe('1');
      expect(await (await fetch(`${origin}/after-status`)).json()).toBe(true);

      await fetch(`${origin}/__deadline`);
      const live = await fetch(`${origin}/_fn/time/getAnswer`, {
        headers: { 'x-aw-stream': 'live' },
        signal: AbortSignal.timeout(2000),
      });
      const frames = await live.text();
      expect(live.headers.get('content-type')).toContain('text/event-stream');
      expect(frames).toContain('"value":42');
      expect(frames).toEndWith(': aw-reconnect\n\n');
    })().finally(() => served.stop());
  }, 60_000);

  it('builds the server as a Cloudflare Worker that renders, serves its assets and answers in workerd', async () => {
    write('worker/index.html', '<!doctype html><html><head><title>worker</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="./src/main.ts"></script></body></html>');
    write('worker/src/main.ts', `import { mount } from '@auwla/runtime';\nimport { Page } from './Page';\nmount('root', Page);\n`);
    write('worker/src/Page.tsx', `let visits = 0;\nexport function Page() { visits++; return <main><h1>On a Worker</h1><p>{visits}</p></main>; }`);
    write('worker/server.ts', `import { serve } from '@auwla/server';\nimport { Page } from './src/Page';\nimport { define } from '#server/define';\nconst app = serve({ define });\napp.ssr(Page);\nexport default app;\n`);
    write('worker/server/define.ts', `import { createDefine } from '@auwla/server';\nexport const define = createDefine();\n`);
    write('worker/server/functions/time.ts', `import { define } from '../define';\nexport const getAnswer = define.function({ async get() { return 42; } });\n`
      // A Worker's bindings reach the application as `platform.env` (`server/application.ts`).
      + `export const getMessage = define.function({ async get(context) { return context.platform.env.MESSAGE; } });\n`);

    const folder = join(root, 'worker');
    expect(parseArguments(['build', 'src/main.ts', '--runtime', 'cloudflare'], folder)).toContain('--runtime needs --server');
    const command = parseArguments(['build', 'src/main.ts', '--server', 'server.ts', '--server-folder', 'server', '--runtime', 'cloudflare'], folder);
    if (typeof command === 'string') throw new Error(command);
    const lines: string[] = [];
    expect(await run(command, (line) => lines.push(line)), lines.join('\n')).toBe(0);

    const config = JSON.parse(readFileSync(join(folder, 'dist', 'wrangler.json'), 'utf8'));
    expect(config).toMatchObject({
      main: './worker.js',
      compatibility_flags: ['nodejs_compat', 'enable_request_signal'],
      assets: { directory: './client', binding: 'ASSETS', run_worker_first: true },
    });

    // workerd, as `wrangler dev` runs it, with the client uploaded as the Worker's assets.
    const worker = new Miniflare(convertV4MiniflareOptions({
      modules: true,
      // One file: the Worker is bundled without chunks.
      scriptPath: join(folder, 'dist', 'worker.js'),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      bindings: { MESSAGE: 'from a binding' },
      assets: {
        directory: join(folder, 'dist', 'client'), binding: 'ASSETS', run_worker_first: true,
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
      },
    }));
    running.push(worker);
    // Miniflare's own fetch cannot reach workerd under Bun; Bun's fetch can, at its address.
    const address = await worker.ready;
    const fetchWorker = (path: string) => fetch(new URL(path, address));
    const page = await (await fetchWorker('/')).text();
    expect(page).toContain('<h1>On a Worker</h1>');
    // Each render owns the module state it writes, on a Worker too.
    expect(await (await fetchWorker('/')).text()).toContain('<p>1</p>');

    const script = /<script[^>]+src="([^"]+)"/.exec(page)?.[1];
    expect(script).toBeDefined();
    const asset = await fetchWorker(new URL(script!, 'http://localhost/').pathname);
    expect(asset.status).toBe(200);
    expect(await asset.text()).toContain('hydrat');

    expect(await (await fetchWorker('/_fn/time/getAnswer')).json()).toBe(42);
    // workerd calls the Worker as `fetch(request, env, ctx)`; found by the Vite acceptance run.
    expect(await (await fetchWorker('/_fn/time/getMessage')).text()).toContain('from a binding');
  }, 60_000);
});

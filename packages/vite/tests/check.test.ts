/** `auwla check` on an app with mistakes in it: the whole command, with a real browser. */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findBrowser } from '@auwla/compiler/check';
import { afterAll, expect, it } from 'bun:test';

const repository = resolve(import.meta.dirname, '../../..');
const cli = join(repository, 'packages/vite/dist/cli.js');
const plugin = pathToFileURL(join(repository, 'packages/vite/dist/index.js')).href;
const fixtures: string[] = [];

afterAll(async () => {
  await Promise.all(fixtures.map((folder) => rm(folder, { recursive: true, force: true })));
});

const APP = `
  import { route } from '@auwla/router';
  import { readings } from './readings';

  function Home() {
    let note = '';
    $effect(() => {
      const timer = setTimeout(() => { note = 'A line that comes late and pushes the rest down.'; }, 400);
      return () => clearTimeout(timer);
    });
    return <main>
      <head><title>Notes</title><meta name="description" content="A place for notes" /></head>
      <h1>Notes</h1>
      <p style="height: 200px; margin: 0" hidden={note === ''}>{note}</p>
      <section style="height: 300px; background: #ddd">What is pushed down</section>
      <p style="color: #999; background: #fff">Too faint</p>
      <button><i></i></button>
      <a href="/notes/1">The first note</a> <a href="/gone">A dead link</a>
      <a href="/about" onClick={() => console.log(readings())}>About</a>
    </main>;
  }
  const About = () => <main><head><title>About</title></head><h1>About</h1></main>;
  function Note() {
    $effect(() => { console.error('the note is broken'); });
    return <main><head><title>Note</title><meta name="description" content="One note" /></head><h1>Note {route.params.id}</h1></main>;
  }
  const Missing = () => <main><h1>Not found</h1></main>;
  export function App() {
    return <div>
      <Home route="/" />
      <About route="/about" />
      <Note route="/notes/:id" />
      <Missing route="/*" route-status={404} />
    </div>;
  }`;

/** Much code that only a click runs. Random letters, as they don't compress away. */
function readings(): string {
  let seed = 7;
  const letters = Array.from({ length: 60_000 }, () => {
    seed = (seed * 48271) % 2147483647;
    return (seed % 36).toString(36);
  }).join('');
  return `export function readings() { return ${JSON.stringify(letters)}; }`;
}

/** A project with these files, and the options of its plugin. */
async function project(options: string, own: Record<string, string>): Promise<string> {
  const parent = join(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, 'check-'));
  fixtures.push(folder);
  await mkdir(join(folder, 'src'));
  const files: Record<string, string> = {
    'src/main.ts': "import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App); if (import.meta.env.DEV) console.error('built for development');",
    'vite.config.mts': `import auwla from ${JSON.stringify(plugin)};
      export default { root: import.meta.dirname, logLevel: 'error', plugins: [auwla(${options})] };`,
    'tsconfig.json': JSON.stringify({
      extends: join(repository, 'tsconfig.json').replaceAll('\\', '/'),
      compilerOptions: { noEmit: true, types: ['@auwla/jsx-plus/types', 'vite/client'] }, include: ['src', '.auwla/**/*.d.ts'],
    }),
    ...own,
  };
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(folder, name), text)));
  return folder;
}

function check(root: string): { said: string; problem: string; status: number | null } {
  const { stdout, stderr, status } = spawnSync('node', [cli, 'check'], { cwd: root, encoding: 'utf8', windowsHide: true });
  const said = stdout.replaceAll('\r', '');
  return { said, problem: `${said}\n${stderr}`, status };
}

it.skipIf(findBrowser() === null)('opens an app without a server, and knows a font that came late', async () => {
  const root = await project("{ clientEntry: 'src/main.ts' }", {
    'src/App.tsx': `export const App = () => <main><h1>Still</h1><p>${'Words in a wide font. '.repeat(20)}</p><p>After them</p></main>;`,
    'src/style.css': `
      @font-face { font-family: Wide; src: url('./wide.woff2'); font-display: swap; }
      p { font: 24px/1.5 Wide, serif; }`,
    'index.html': `<!doctype html><html lang="en"><head><title>Still</title><meta name="description" content="One page">
      <meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/src/style.css"></head>
      <body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>`,
  });
  await copyFile(join(repository, 'website/src/fonts/jetbrains.woff2'), join(root, 'src/wide.woff2'));

  const { said, problem, status } = check(root);
  expect(said, problem).toMatch(/^ {2}\/ +\d+ +\d\.\d s/m);
  expect(said, problem).toContain('The font Wide arrived just then');
  expect(said, problem).toContain('1 thing to fix.');
  expect(status, problem).toBe(0);
}, 120_000);

it.skipIf(findBrowser() === null)('opens the pages of the built app and says what to fix', async () => {
  const root = await project("{ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'node' }", {
    'src/App.tsx': APP,
    'src/readings.ts': readings(),
    'index.html': '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
    'server.ts': `import { createDefine, serve } from '@auwla/server'; import { App } from './src/App';
      const app = serve({ define: createDefine() }); app.ssr(App); export default app;`,
  });
  const { said, problem, status } = check(root);

  expect(said, problem).toContain('Types: no mistakes.');
  // The route with a parameter is opened through the link to it.
  expect(said.match(/^Opening .*$/gm), problem).toEqual(['Opening /', 'Opening /about', 'Opening /notes/1']);
  expect(said).toMatch(/^ {2}\/ +\d+ +\d\.\d s/m);

  expect(said).toContain('Links lead nowhere');
  expect(said).toContain('/gone answers 404, linked from /');
  expect(said).toContain('The page reported a mistake: the note is broken (/notes/1)');
  expect(said).toContain('Parts of the page move while it loads (/)');
  expect(said).toMatch(/after \d\.\d s: <section> "What is pushed down" went from/);
  expect(said).toMatch(/The page loads code that it does not run[^]*in src\/readings\.ts/);
  expect(said).toContain('#999999 on #ffffff: contrast 2.8, needs 4.5: <p> "Too faint"');
  expect(said).toContain('A button has no name for people who cannot see it (/)');
  expect(said).toContain('The page does not describe itself (/about)');
  expect(status, problem).toBe(1);

  // What was built is what `auwla build` builds.
  expect(said).not.toContain('built for development');
  const maps = readdirSync(join(root, 'dist'), { recursive: true }).filter((file) => String(file).endsWith('.map'));
  expect(maps).toEqual([]);
  expect(existsSync(join(root, 'dist/client'))).toBe(true);
}, 120_000);

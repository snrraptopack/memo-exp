/**
 * The native build's own steps (`src/build/native-build.ts`): finding the app's root component from the
 * browser's entry, and loading every page with the app. Building whole bundles is the smoke
 * checks' part (`tests/smoke/run.ts`), and `vite build` with `universal: true` the browser
 * test's (`browser.test.ts`, Huddle).
 */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPagesWithTheApp, withNativeImports } from '../src/build/module-imports.ts';
import { buildNative, findRootComponent, pageOf, tagsWithoutNative, type CompiledApp } from '../src/build/native-build.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A project folder holding `entry` at `path`. */
function projectWith(path: string, entry: string): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-native-build-'));
  folders.push(root);
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), entry);
  return root;
}

it('finds the component the entry mounts, and the module it imports it from', () => {
  const root = projectWith('src/main.ts', "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\n\nmount('root', App);\n");
  expect(findRootComponent(root, 'src/main.ts')).toEqual({ module: './src/App.auwla', exportName: 'App' });
});

it('follows a renamed import', () => {
  const root = projectWith('main.ts', "import { mount } from '@auwla/runtime';\nimport { Shell as Root } from './ui/Shell.auwla';\nmount(\"app\", Root);\n");
  expect(findRootComponent(root, 'main.ts')).toEqual({ module: './ui/Shell.auwla', exportName: 'Shell' });
});

it('says what it needs when the entry mounts nothing, or a component of its own', () => {
  const nothing = projectWith('main.ts', "console.log('no app');\n");
  expect(() => findRootComponent(nothing, 'main.ts')).toThrow("mount('root', App)");

  const own = projectWith('main.ts', "import { mount } from '@auwla/runtime';\nfunction App() {}\nmount('root', App);\n");
  expect(() => findRootComponent(own, 'main.ts')).toThrow('its own module');

  expect(() => findRootComponent(nothing, 'missing.ts')).toThrow('does not exist');
});

it('says where the app has a tag that a native page shows as a plain box', () => {
  const root = projectWith('src/Prices.auwla', 'component Prices() {\n  <main>\n    <table><tr><td>1</td></tr></table>\n  </main>\n}\n');
  const compiled = 'const $t0 = ["main",0,["table",0,["tr",0,["td",0,"1"]]]];\n';
  expect(tagsWithoutNative({ './src/Prices.auwla': compiled }, root)).toEqual([
    './src/Prices.auwla:3: <table>',
    './src/Prices.auwla:3: <tr>',
    './src/Prices.auwla:3: <td>',
  ]);

  // A list of words in the app's own code is no template.
  expect(tagsWithoutNative({ './src/words.ts': 'const kinds = ["table", "chair"];\n' }, root)).toEqual([]);
});

it('gives an app with a <canvas> the way to the host, and the half of it in the other thread, whatever else it uses', () => {
  const entryOf = (browserParts: readonly string[]) => pageOf({ files: new Map(), styles: {} } as unknown as CompiledApp, {
    options: { root: '.' }, component: { module: './App.auwla', exportName: 'App' }, work: '.', network: false, apis: [], browserParts,
  });
  // Files of its pixels come from the host, and Lynx's pictures of it from the thread behind the page.
  const drawing = entryOf(['elements/canvas/canvas.ts']);
  expect(drawing).toContain('hostCalls: connectHostCalls, apis: {  }');
  expect(drawing).toContain(', { apis: serveHostCalls, ownApis: { shots: takeShot } });');
  expect(entryOf([])).not.toMatch(/HostCalls|takeShot/);
});

it('loads every page with the app, registering each with the router', () => {
  const compiled = [
    "import { installRouteTable as $installRouteTable, prepareInitialRouteModules as $prepareInitialRouteModules } from '@auwla/router/internal';",
    '$installRouteTable([{ componentKey: "./Home.auwla#Home", moduleLoader: () => import("./Home.auwla").then((m) => [m["Home"]]) }]);',
    'await $prepareInitialRouteModules();',
    'export {};',
    '',
  ].join('\n');

  const loaded = loadPagesWithTheApp(compiled);
  expect(loaded).toContain('import * as __awPage0 from "./Home.auwla";');
  expect(loaded).toContain('__awRegisterRoute("./Home.auwla#Home", __awPage0["Home"]);');
  expect(loaded).toContain('moduleLoader: () => Promise.resolve([__awPage0["Home"]])');
  expect(loaded).not.toContain('import(');
  expect(loaded).not.toContain('await');

  // With a `$routed`, the module waits for the first page's data, which the native page does itself.
  const waits = "import { prepareInitialRoute as $prepareInitialRoute } from '@auwla/router/internal';\nresume(await flush($prepareInitialRoute()));\nexport {};\n";
  expect(loadPagesWithTheApp(waits)).not.toContain('await');

  // A module with no pages is left as it was.
  expect(loadPagesWithTheApp('export const x = 1;\n')).toBe('export const x = 1;\n');
});

it('leaves an import that an app shows in its text as it is', () => {
  const shown = [
    'const _template = "<p>import(\'react\')</p>";',
    "const words = `\nimport './theme.css';\nimport { App } from './App.auwla'\nawait $prepareInitialRoute()`;",
    '// import("./a.js")',
    '',
  ].join('\n');
  const nativeOf = (code: string) => withNativeImports(loadPagesWithTheApp(code), (specifier) => (specifier.startsWith('.') ? `/app/${specifier}` : undefined));
  expect(nativeOf(shown)).toBe(shown);
  expect(nativeOf(`import '@auwla/runtime/hydrate';\nimport a from './a.png';\nexport { b } from "../b.svg";\nimport c from 'c';\n${shown}`))
    .toBe(`import a from "/app/./a.png";\nexport { b } from "/app/../b.svg";\nimport c from 'c';\n${shown}`);
  // One that the app does ask for is not known here.
  expect(() => nativeOf(`${shown}import('./later.js');`)).toThrow('import()');
});

it('gives an app the native APIs it uses, and no others', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'auwla-apis-'));
  try {
    const build = (name: string, leaveOut: readonly string[] = []) => buildNative({
      root: join(import.meta.dir, 'fixtures', name),
      clientEntry: 'main.ts',
      outDir,
      leaveOut,
    });
    const names = async (built: ReturnType<typeof build>) => (await built).apis.map((api) => api.name);

    // Through the real bundler, which rewrites the app's code: `navigator.vibrate?.(12)` too.
    expect(await names(build('phone'))).toEqual(['clipboard', 'share', 'vibrate', 'location', 'notification', 'files']);
    expect(await names(build('phone', ['share']))).toEqual(['clipboard', 'vibrate', 'location', 'notification', 'files']);
    expect(await names(build('counter'))).toEqual([]);
    // Nor the network, or a drawing library: the page's own code must not look like an app that uses them.
    const { network, elements } = await build('counter');
    expect([network, elements]).toEqual([false, []]);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}, 60_000);

it('builds an app whose package has what the engine cannot read', async () => {
  const root = join(import.meta.dir, 'fixtures', `.package-${Math.random().toString(36).slice(2)}`);
  const library = join(root, 'node_modules', 'words');
  mkdirSync(library, { recursive: true });
  writeFileSync(join(library, 'package.json'), '{ "name": "words", "version": "1.0.0", "type": "module", "main": "index.js" }');
  // `\p{L}`, a dash that is escaped, and `??=`. Each of them stopped the build.
  writeFileSync(join(library, 'index.js'), 'let count;\nexport const isWord = (text) => { count ??= 0; return /^[\\p{L}\\-]+$/u.test(text); };\n');
  writeFileSync(join(root, 'main.ts'), "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\nmount('app', App);\n");
  writeFileSync(join(root, 'App.auwla'), "import { isWord } from 'words';\nexport function App() {\n  return <p>String(isWord('well-known'))</p>;\n}\n");
  try {
    const { bundle } = await buildNative({ root, clientEntry: 'main.ts', quiet: true });
    expect(readFileSync(bundle).length).toBeGreaterThan(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

// Windows only: elsewhere two spellings are two folders.
it.if(process.platform === 'win32')('builds one app from either spelling of the drive', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'auwla-drive-'));
  try {
    const bundleFrom = async (drive: string) => {
      const spelled = (path: string) => drive + path.slice(1).replaceAll('\\', '/');
      const build = await import(`file:///${spelled(join(import.meta.dir, '../src/build/native-build.ts'))}`) as { buildNative: typeof buildNative };
      const { bundle } = await build.buildNative({
        root: spelled(join(import.meta.dir, 'fixtures/todo')),
        clientEntry: 'main.ts',
        outDir,
        checks: spelled(join(import.meta.dir, 'smoke/todo-probe.ts')),
        quiet: true,
      });
      return readFileSync(bundle);
    };
    // The page and the app both reach this package. Taken for two, the bundle differed, and what the page put in one
    // the app looked for in the other.
    const upper = await bundleFrom(import.meta.dir[0]!.toUpperCase());
    const lower = await bundleFrom(import.meta.dir[0]!.toLowerCase());
    expect(lower.equals(upper)).toBe(true);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}, 60_000);

it('sees whether the styles leave room for the clock, and not only a comment', async () => {
  const project = (component: string) => {
    const root = join(import.meta.dir, 'fixtures', `.room-${Math.random().toString(36).slice(2)}`);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'main.ts'), "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\nmount('app', App);\n");
    writeFileSync(join(root, 'App.auwla'), component);
    return root;
  };
  const app = (style: string, inline = '') => `export function App() {\n  return <header class="top"${inline}>"Notes"</header>;\n}\n<style>\n  .top { ${style} }\n</style>\n`;
  const roots = [
    project(app('padding-top: calc(env( safe-area-inset-top, 0px ) + 12px);')),
    project(app('color: red;', ' style="padding-top: env(safe-area-inset-top)"')),
    project(app('padding-bottom: env(safe-area-inset-bottom); /* not env(safe-area-inset-top) */')),
  ];
  try {
    const rooms: boolean[] = [];
    for (const root of roots) {
      rooms.push((await buildNative({ root, clientEntry: 'main.ts', quiet: true })).leavesRoom);
    }
    expect(rooms).toEqual([true, true, false]);
  } finally {
    roots.forEach((root) => rmSync(root, { recursive: true, force: true }));
  }
}, 60_000);

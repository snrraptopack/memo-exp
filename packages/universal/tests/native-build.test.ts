/**
 * The native build's own steps (`src/build/native-build.ts`): finding the app's root component from the
 * browser's entry, and loading every page with the app. Building whole bundles is the smoke
 * checks' part (`tests/smoke/run.ts`), and `vite build` with `universal: true` the browser
 * test's (`browser.test.ts`, Huddle).
 */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPagesWithTheApp, withNativeImports } from '../src/build/module-imports.ts';
import { buildNative, findRootComponent, pageOf, tagsWithoutNative, type CompiledApp, stylesOf, usedBrowserParts } from '../src/build/native-build.ts';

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
  const root = projectWith('src/Prices.auwla', 'component Prices() {\n  <main>\n    <table><tr><td><embed src="/a.pdf" /></td></tr></table>\n    <object />\n  </main>\n}\n');
  const compiled = 'const $t0 = ["main",0,["table",0,["tr",0,["td",0,["embed",["src","/a.pdf"]]]]],["object",0]];\n';
  expect(tagsWithoutNative({ './src/Prices.auwla': compiled }, root)).toEqual([
    './src/Prices.auwla:3: <embed>',
    './src/Prices.auwla:4: <object>',
  ]);

  // A list of words in the app's own code is no template.
  expect(tagsWithoutNative({ './src/words.ts': 'const kinds = ["object", "chair"];\n' }, root)).toEqual([]);
});

it('gives only an app with a <progress> or a <meter> what draws one', () => {
  expect(usedBrowserParts('const $t0 = ["main",0,["progress",0]];')).toEqual(['elements/progress/progress.ts']);
  expect(usedBrowserParts('const $t0 = ["main",0,["meter",["max","5"]]];')).toEqual(['elements/progress/progress.ts']);
  expect(usedBrowserParts('const $t0 = ["main",0]; const kinds = ["progress", "done"]; let progress = 1;')).toEqual([]);
});

it('gives only an app with a <table> what lays one out', () => {
  expect(usedBrowserParts('const $t0 = ["main",0,["table",0,["tr",0]]];')).toEqual(['elements/table/table.ts']);
  expect(usedBrowserParts('const $t0 = ["main",0]; const kinds = { table: 1 };')).toEqual([]);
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

it('keeps the last data of an app that asks a server, of the version its settings name', () => {
  const entryOf = (keepData?: boolean | { version: number }) => pageOf({ files: new Map(), styles: {}, readsData: true } as unknown as CompiledApp, {
    options: { root: '.', ...(keepData === undefined ? {} : { keepData }) }, component: { module: './App.auwla', exportName: 'App' }, work: '.', network: true, apis: [], browserParts: [],
  });
  expect(entryOf()).toContain('keepData: { start: keepData, runtime: getActiveDataRuntime, reload: reloadData, textOf: answerText, remember: rememberAnswer, version: 1 }');
  expect(entryOf(true)).toBe(entryOf());
  expect(entryOf({ version: 3 })).toContain('remember: rememberAnswer, version: 3 }');
  expect(entryOf(false)).not.toContain('keepData');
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

  // After what the app imports itself, as in a browser: a page's styles win over the app's.
  const withStyles = loadPagesWithTheApp(`${compiled}import "./App.auwla.css";\n`);
  expect(withStyles.indexOf('./App.auwla.css')).toBeLessThan(withStyles.indexOf('from "./Home.auwla"'));

  // With a `$routed`, the module waits for the first page's data, which the native page does itself.
  const waits = "import { prepareInitialRoute as $prepareInitialRoute } from '@auwla/router/internal';\nresume(await flush($prepareInitialRoute()));\nexport {};\n";
  expect(loadPagesWithTheApp(waits)).not.toContain('await');

  // A route that shows one of several pages has them all.
  const several = loadPagesWithTheApp(compiled.replace(' }]);', ', also: [{ componentKey: "./SignIn.auwla#SignIn", moduleLoader: () => import("./SignIn.auwla").then((m) => [m["SignIn"]]) }] }]);'));
  expect(several).toContain('__awRegisterRoute("./Home.auwla#Home", __awPage0["Home"]);\n__awRegisterRoute("./SignIn.auwla#SignIn", __awPage1["SignIn"]);');
  expect(several).toContain('also: [{ componentKey: "./SignIn.auwla#SignIn", moduleLoader: () => Promise.resolve([__awPage1["SignIn"]]) }]');
  expect(several).not.toContain('import(');

  // A module with no pages is left as it was.
  expect(loadPagesWithTheApp('export const x = 1;\n')).toBe('export const x = 1;\n');
});

it("lists an app's styles in the order a browser applies them, whatever order the compiler found its modules in", () => {
  const output = {
    './App.auwla': [
      "import { Card } from './parts.ts';",
      "import { Row } from './Row.auwla';",
      '$installRouteTable([{ componentKey: "./Home.auwla#Home", moduleLoader: () => import("./Home.auwla").then((m) => [m["Home"]]) }]);',
      'import "./App.auwla.css";',
    ].join('\n'),
    './Home.auwla': 'import { Row } from \'./Row.auwla\';\nimport "./Home.auwla.css";',
    './Row.auwla': 'import "./Row.auwla.css";',
    './Card.auwla': 'import "./Card.auwla.css";',
    './parts.ts': "export { Card } from './Card.auwla';",
  };
  const css = Object.fromEntries(['Home', 'App', 'Row', 'Card'].map((name) => [`./${name}.auwla.css`, `.${name}{top:0}`]));
  const { sheets } = stylesOf({ client: { ok: true, output, css } } as never, '/app');
  expect(sheets.map(({ css: text }) => text)).toEqual(['.Card{top:0}', '.Row{top:0}', '.App{top:0}', '.Home{top:0}']);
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
  // One that the app does ask for is where the module is, as with the others.
  expect(nativeOf(`${shown}const later = () => import('./later.js');`)).toBe(`${shown}const later = () => import("/app/./later.js");`);
});

it('names what an import() needs on native, where every module is in one file', () => {
  expect(() => loadPagesWithTheApp('const page = (name) => import(`./pages/${name}.js`);')).toThrow("import('./later.ts')");
  // A page that the compiler loads in another way than this knows would be missing at the first address.
  expect(() => loadPagesWithTheApp('install([{ moduleLoader: () => import("./Home.auwla") }]);')).toThrow('does not know');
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

/** Build an app of this one module, which imports the package `library`. */
async function buildWith(library: string, code: string, app: string) {
  const root = join(import.meta.dir, 'fixtures', `.package-${Math.random().toString(36).slice(2)}`);
  const folder = join(root, 'node_modules', library);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), `{ "name": "${library}", "version": "1.0.0", "type": "module", "main": "index.js" }`);
  writeFileSync(join(folder, 'index.js'), code);
  writeFileSync(join(root, 'main.ts'), "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\nmount('app', App);\n");
  writeFileSync(join(root, 'App.auwla'), app);
  try {
    const { bundle, apis, elements } = await buildNative({ root, clientEntry: 'main.ts', quiet: true });
    return { size: readFileSync(bundle).length, apis: apis.map(({ name }) => name), elements: elements.map(({ name }) => name) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('builds an app whose package has what the engine cannot read', async () => {
  // `\p{L}`, a dash that is escaped, and `??=`. Each of them stopped the build.
  const { size } = await buildWith(
    'words',
    'let count;\nexport const isWord = (text) => { count ??= 0; return /^[\\p{L}\\-]+$/u.test(text); };\n',
    "import { isWord } from 'words';\nexport function App() {\n  return <p>String(isWord('well-known'))</p>;\n}\n",
  );
  expect(size).toBeGreaterThan(0);
}, 60_000);

it.each([
  ['a <canvas>', "export const draw = (box) => { const board = document.createElement('canvas'); board.getContext('2d').fillRect(0, 0, 9, 9); box.append(board); };\n", ['canvas'], []],
  // As three.js has it: the tag goes through a function, and so do its pictures.
  ['WebGL', "const make = (tag) => document.createElementNS('http://www.w3.org/1999/xhtml', tag);\nexport const draw = (box) => { const board = make('canvas'); board.getContext('webgl2').clear(16384); box.append(board); };\n", ['canvas', 'webgl'], ['pictures']],
])('gives an app what the phone needs for %s that only its package uses', async (_what, code, elements, apis) => {
  const built = await buildWith('charts', code, "import { draw } from 'charts';\nexport function App() {\n  return <div ref={(box) => draw(box)} />;\n}\n");
  expect(built.elements).toEqual(elements);
  expect(built.apis).toEqual(apis);
}, 60_000);

it.each([
  ['unlock', 'canUnlock', 'unlock'],
  ['unlock', 'hideWhenAway', 'unlock'],
  ['permissions', 'canOpenSettings', 'permissions'],
])('finds %s in an app that uses %s alone, whose code for a device without it does nothing', async (module, use, api) => {
  const built = await buildWith('guard', `export { ${use} as use } from '@auwla/universal/${module}';\n`, "import { use } from 'guard';\nexport function App() {\n  return <button onClick={async () => { console.log(await use(true)); }}>'Ask'</button>;\n}\n");
  expect(built.apis).toEqual([api]);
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

it("lays the app's background under a page of the desktop, and not under a phone's, whose window has it", async () => {
  const root = join(import.meta.dir, 'fixtures', `.ground-${Math.random().toString(36).slice(2)}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'main.ts'), "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\nmount('app', App);\n");
  writeFileSync(join(root, 'App.auwla'), 'export function App() {\n  return <p>"Hi"</p>;\n}\n');
  try {
    const rules: boolean[] = [];
    for (const fontsGo of ['beside', 'apart'] as const) {
      const { bundle } = await buildNative({ root, clientEntry: 'main.ts', quiet: true, fontsGo });
      // As Lynx keeps a rule with a variable. The variable's name alone is in the page's own code too.
      rules.push(readFileSync(bundle, 'latin1').includes('{{--aw-ground}}'));
    }
    expect(rules).toEqual([true, false]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('puts in the fonts and the pictures that an app brings itself', async () => {
  const root = join(import.meta.dir, 'fixtures', `.brings-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, 'public', 'flags'), { recursive: true });
  const font = new URL('../../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', import.meta.url);
  writeFileSync(join(root, 'mono.woff2'), readFileSync(font));
  const drawing = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="${color}"/></svg>`;
  writeFileSync(join(root, 'public', 'flags', 'gh.svg'), drawing('#a1b2c3'));
  writeFileSync(join(root, 'public', 'unused.svg'), drawing('#d4e5f6'));
  writeFileSync(join(root, 'chart.svg'), '<svg viewBox="0 0 9 9"><text y="5">March</text></svg>');
  writeFileSync(join(root, 'main.ts'), "import { mount } from '@auwla/runtime';\nimport { App } from './App.auwla';\nmount('app', App);\n");
  writeFileSync(join(root, 'App.auwla'), [
    "import chart from './chart.svg';\nexport function App() {\n  return <main><img src=\"/flags/gh.svg\" alt=\"Ghana\" /><img src={chart} alt=\"\" /></main>;\n}\n<style global>",
    "@font-face { font-family: 'My Mono'; src: url(./mono.woff2) format('woff2'); font-weight: 100 900; }",
    "p { font-family: 'My Mono', monospace; }\n</style>\n",
  ].join('\n'));
  try {
    const { bundle, fonts, browserParts } = await buildNative({ root, clientEntry: 'main.ts', quiet: true });
    expect(fonts.map(({ family }) => family)).toEqual(['My Mono']);
    // There are words in one of its drawings, and pictures in none.
    expect(browserParts).toContain('elements/svg/desktop-words.ts');
    expect(browserParts).not.toContain('elements/svg/pictures.ts');
    // Beside the bundle, and as a font that Lynx can read.
    const files = readdirSync(join(bundle, '..', 'fonts'));
    expect(files).toEqual([expect.stringMatching(/^My-Mono\.\w+\.ttf$/)]);
    expect(readFileSync(join(bundle, '..', 'fonts', files[0]!)).readUInt32BE(0)).toBe(0x00010000);

    const text = readFileSync(bundle, 'latin1');
    const has = (color: string) => text.includes(Buffer.from(drawing(color)).toString('base64')) || text.includes(encodeURIComponent(color)) || text.includes(color);
    expect(has('#a1b2c3')).toBe(true);
    expect(has('#d4e5f6')).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('keeps each file that only does something as it loads: the bundler drops one that package.json does not name', () => {
  const folder = join(import.meta.dir, '..');
  const { sideEffects } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { sideEffects: string[] };
  const parts = readFileSync(join(folder, 'src/build/native-build.ts'), 'utf8').matchAll(/(?:_PART = |file: )'((?:lynx|elements)\/[^']+\.ts)'/g);
  const files = [...parts].map(([, file]) => `./${file}`);
  expect(files).toContain('./elements/svg/drawing-styles.ts');
  // This one also gives what its half in the other thread asks for, and is named there.
  expect(files.filter((file) => !sideEffects.includes(file) && file !== './lynx/saved/document-cookie.ts')).toEqual([]);
});

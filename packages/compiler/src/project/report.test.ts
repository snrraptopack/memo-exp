/**
 * The build report (`report.ts`): what the first page and each route load, where the bytes come
 * from, what the compiler emitted, and the budget. A real build feeds it in `cli.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { gzipSync } from 'node:zlib';
import { buildReport, checkBudget, formatReport, pageFiles, parseSize, readBundleFile, type BundleFile, type ReportInput } from './report';

const code = (characters: number) => 'x'.repeat(characters);

/**
 * A page loading `main.js`, which imports `shared.js`; the profile route's `profile.js` imports
 * `shared.js` too, and `chart.js`, with a stylesheet.
 */
const FILES: BundleFile[] = [
  {
    file: 'main.js', contents: code(400), imports: ['shared.js'], dynamicImports: ['profile.js'],
    modules: [{ id: './src/App.tsx', bytes: 100 }, { id: '/repo/node_modules/@auwla/runtime/dist/index.js', bytes: 300 }],
  },
  { file: 'shared.js', contents: code(200), modules: [{ id: '/repo/node_modules/@auwla/router/dist/index.js', bytes: 50 }] },
  {
    file: 'profile.js', contents: code(300), imports: ['shared.js', 'chart.js'], css: ['profile.css'],
    modules: [{ id: './src/Profile.aw.tsx', bytes: 300 }],
  },
  { file: 'chart.js', contents: code(100), modules: [{ id: '/repo/node_modules/chart/index.js', bytes: 100 }] },
  { file: 'profile.css', contents: code(50) },
  { file: 'base.css', contents: code(20) },
];

const PROJECT: ReportInput['project'] = {
  output: { './src/App.tsx': code(500), './src/Profile.tsx': code(10), './src/Profile.aw.tsx': code(700) },
  authoredLengths: { './src/App.tsx': 100, './src/Profile.tsx': 200 },
  routeComponents: { './src/Profile.aw.tsx#Profile': './src/Profile.aw.tsx' },
  routeLoads: { '/': [], '/profile': ['./src/Profile.aw.tsx#Profile'] },
};

const packageOf = (id: string) => /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)![1]!;
const report = buildReport({ files: FILES, initial: ['main.js', 'base.css'], project: PROJECT, packageOf });
const gzip = (characters: number) => gzipSync(code(characters)).length;

describe('the build report', () => {
  it('counts what the first page loads: its scripts, what they import, and its stylesheets', () => {
    expect(report.initial.files).toEqual(['base.css', 'main.js', 'shared.js']);
    expect(report.initial.js).toEqual({ bytes: 600, gzip: gzip(400) + gzip(200) });
    expect(report.initial.css).toEqual({ bytes: 20, gzip: gzip(20) });
  });

  it('counts what each route adds, and leaves out what the first page loaded already', () => {
    const [home, profile] = report.routes;
    expect(home).toMatchObject({ pattern: '/', adds: { files: [] }, js: report.initial.js });
    expect(profile!.pattern).toBe('/profile');
    expect(profile!.adds.files).toEqual(['chart.js', 'profile.css', 'profile.js']);
    expect(profile!.adds.js.bytes).toBe(400);
    expect(profile!.js.gzip).toBe(report.initial.js.gzip + gzip(300) + gzip(100));
  });

  it("shares the first page's JavaScript out by package, at the minified size", () => {
    // `shared.js` names one module, so its 200 bytes are all the router's, though it counted 50.
    expect(report.packages).toEqual([
      { name: '@auwla/runtime', bytes: 300, share: 0.5 },
      { name: '@auwla/router', bytes: 200, share: 200 / 600 },
      { name: 'app', bytes: 100, share: 100 / 600 },
    ]);
    expect(report.modules.find((module) => module.id === '/repo/node_modules/chart/index.js'))
      .toMatchObject({ package: 'chart', bytes: 100, initial: false });
  });

  it("counts a module's companion with it, and what each ships", () => {
    expect(report.emitted.modules).toEqual([
      { path: './src/Profile.tsx', authored: 200, emitted: 710, shipped: 300 },
      { path: './src/App.tsx', authored: 100, emitted: 500, shipped: 100 },
    ]);
    expect(report.emitted).toMatchObject({ authored: 300, emitted: 1210, shipped: 400 });
  });

  it("counts a route module's copies with the module they copy", () => {
    const copies = buildReport({
      files: [{ file: 'board.js', contents: code(100), modules: [{ id: './src/Pages.aw-Board.tsx', bytes: 100 }] }],
      initial: [],
      project: {
        output: { './src/Pages.tsx': code(300), './src/Pages.aw-Board.tsx': code(120), './src/Pages.aw-Editor.tsx': code(150) },
        authoredLengths: { './src/Pages.tsx': 90 },
      },
    });
    expect(copies.emitted.modules).toEqual([{ path: './src/Pages.tsx', authored: 90, emitted: 570, shipped: 100 }]);
  });

  it('prints the loads, the packages and the largest modules', () => {
    const lines = formatReport(report);
    expect(lines[0]).toBe('auwla: build report (JavaScript gzipped)');
    expect(lines).toContain(`  first page  ${gzip(400) + gzip(200)} B in 2 scripts, CSS ${gzip(20)} B`);
    expect(lines.some((line) => /^ {2}\/profile {2}\d+ B \(\+\d+ B\)$/.test(line))).toBe(true);
    expect(lines).toContain('  first page by package: @auwla/runtime 50%, @auwla/router 33%, app 17%');
    expect(lines).toContain('    ./src/Profile.tsx 300 B from 200 B (1.5×)');
  });
});

describe('a build budget', () => {
  it('reads sizes in bytes and units', () => {
    expect(parseSize(1200)).toBe(1200);
    expect(parseSize('40 kB')).toBe(40_000);
    expect(parseSize('1.5KiB')).toBe(1536);
    expect(parseSize('2 MB')).toBe(2_000_000);
    expect(parseSize('40k')).toBeNull();
    expect(parseSize(-1)).toBeNull();
  });

  it('passes a build within it, and fails one over it with what is over', () => {
    expect(checkBudget(report, { initial: '10 kB', route: '10 kB' }, 'vite.config.ts')).toBeNull();
    const over = checkBudget(report, { initial: 10, routes: { '/profile': 20 } }, 'vite.config.ts')!;
    expect(over.message).toContain(`The build loads more JavaScript than its budget allows: the first page loads ${report.initial.js.gzip} B, over 10 B; /profile loads`);
    expect(over.message).toContain('[AW-P007]');
  });

  it('names a few routes over it, and counts the rest', () => {
    const many = { ...report, routes: ['/a', '/b', '/c', '/d', '/e'].map((pattern) => ({ ...report.routes[0]!, pattern })) };
    const over = checkBudget(many, { route: 1 }, 'vite.config.ts')!;
    expect(over.message.split('\n')[0]).toMatch(/\/a loads .*; \/b loads .*; \/c loads .*; 2 more routes/);
  });

  it("says when a size can't be read", () => {
    const error = checkBudget(report, { route: '5 kilobytes' }, 'vite.config.ts')!;
    expect(error.message).toContain("The budget's route size '5 kilobytes' can't be read");
  });
});

describe('reading a bundle', () => {
  it("finds a page's scripts and stylesheets below where it is served", () => {
    const html = `<script type="module" src="/app/assets/index.js"></script>
      <link rel="modulepreload" href="/app/assets/shared.js"><link rel="stylesheet" href='./base.css'>
      <link rel="icon" href="/app/icon.svg"><script src="https://cdn.example/x.js"></script>`;
    expect(pageFiles(html, '/app/')).toEqual(['assets/index.js', 'assets/shared.js', 'base.css']);
  });

  it('finds them under a CDN the build is served from, and still skips a third party', () => {
    const html = `<script type="module" src="https://cdn.example.com/app/assets/index.js"></script>
      <link rel="stylesheet" href="https://cdn.example.com/app/assets/index.css">
      <script src="https://other.example/x.js"></script>`;
    expect(pageFiles(html, 'https://cdn.example.com/app/')).toEqual(['assets/index.js', 'assets/index.css']);
  });

  it('tells the imports a script makes while it starts from those it keeps for later', () => {
    // How Vite writes a top-level `await import()`, a route's loader and a listener.
    const script = [
      'const page = await p(async () => ({ ...await import(`./page.js`) }), []);',
      'const all = await Promise.all([p(() => import("./both.js"))]);',
      '(() => import("./now.js"))();',
      'import("./plain.js");',
      'install([{ moduleLoader: () => p(() => import("./route.js")) }]);',
      'addEventListener("click", () => import("./click.js"));',
      'p(() => import("./unawaited-call.js"));',
      'class A { field = import("./field.js"); static shared = import("./static.js"); }',
    ].join('\n');
    const file = readBundleFile('assets/main.js', script, undefined, (source) => source);
    expect(file.startupImports).toEqual(['assets/page.js', 'assets/both.js', 'assets/now.js', 'assets/plain.js', 'assets/static.js']);
    expect(file.dynamicImports).toContain('assets/route.js');
  });

  it("counts what the first page imports while it starts, read from the code when a bundler doesn't say", () => {
    const files: BundleFile[] = [
      { file: 'main.js', contents: 'await p(() => import("./data.js"));install({ moduleLoader: () => import("./route.js") });', dynamicImports: ['data.js', 'route.js'] },
      { file: 'data.js', contents: code(300), imports: ['table.js'] },
      { file: 'table.js', contents: code(100) },
      { file: 'route.js', contents: code(500) },
    ];
    const started = buildReport({ files, initial: ['main.js'], project: { output: {}, authoredLengths: {} } });
    expect(started.initial.files).toEqual(['data.js', 'main.js', 'table.js']);
  });

  it("reads a script's imports and its modules from its source map", () => {
    const script = 'import{a}from"./chunk.js";export*from"../up.js";import("./lazy.js");\nb()';
    // Line 1: column 0 from source 0, column 26 from source 1. Line 2: unmapped.
    const map = JSON.stringify({ version: 3, sources: ['../src/a.ts', '../src/b.ts'], mappings: 'AAAA,0BCAA;' });
    // Sources are named from the output folder: the map's own folder, then the source.
    const file = readBundleFile('assets/main.js', script, map, (source) => `./${source}`);
    expect(file.imports).toEqual(['assets/chunk.js', 'up.js']);
    expect(file.dynamicImports).toEqual(['assets/lazy.js']);
    // It runs as the script starts.
    expect(file.startupImports).toEqual(['assets/lazy.js']);
    expect(file.modules).toEqual([
      { id: '(bundler)', bytes: 4 },
      { id: './src/a.ts', bytes: 26 },
      { id: './src/b.ts', bytes: script.indexOf('\n') + 1 - 26 },
    ]);
  });
});

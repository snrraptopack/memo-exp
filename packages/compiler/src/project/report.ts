/**
 * The build report (`wiki/compiler/project.md`, "Build report"; FINALIZE P9 and P11).
 *
 * After a browser build, the report says:
 *
 * - what the first page loads, and what each route adds to it, gzipped as a server sends it;
 * - which packages and modules the JavaScript every page loads is made of;
 * - how much code the compiler emitted for each of the app's modules, beside what was written.
 *
 * and a budget fails the build when the first page or a route loads more JavaScript than it allows.
 *
 * Every tool hands it what its bundler wrote (`BundleFile`), then prints, writes and checks the same
 * report, so the tools can't drift apart (`wiki/rules.md`, rule 17). Vite knows each chunk's
 * imports and modules; Bun's outputs are read here (`readBundleFile`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parse, walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { decodeMappings } from '../core/emit/source-map';
import type { CompiledProject } from './project';
import { SETUP_ERRORS } from './setup-errors';

/** Where a tool writes the report, under the project's root, with the other generated files. */
export const BUILD_REPORT_FILE = '.auwla/build-report.json';

/** One file a bundler wrote. */
export interface BundleFile {
  /** Where it is, relative to the output folder, with `/`: `assets/index-4f2a.js`. */
  readonly file: string;
  readonly contents: string | Uint8Array;
  /** The files it loads with itself (static imports), as `file` names them. */
  readonly imports?: readonly string[];
  /** The files it may load later (`import()`). */
  readonly dynamicImports?: readonly string[];
  /**
   * Those of `dynamicImports` it loads while it starts, before the page can run: a top-level
   * `await import(…)`, for one (`startupImportsOf`). Read from its code when left out.
   */
  readonly startupImports?: readonly string[];
  /** The stylesheets that load with it. */
  readonly css?: readonly string[];
  /**
   * The modules in it, and how much of it each is. An app module is named by its project path
   * (`./src/App.tsx`), anything else by its file path. Any unit will do: the report shares the
   * file's real size out among them in the same proportions.
   */
  readonly modules?: readonly ModuleBytes[];
}

export interface ModuleBytes {
  readonly id: string;
  readonly bytes: number;
}

export interface ReportInput {
  readonly files: readonly BundleFile[];
  /** What the page loads before anything else: its scripts and stylesheets (`pageFiles`). */
  readonly initial: readonly string[];
  /** The browser's build. */
  readonly project: Pick<CompiledProject, 'output' | 'authoredLengths' | 'routeLoads' | 'routeComponents'>;
  /** The package a module that isn't the app's belongs to. Default: its nearest `package.json`'s name. */
  readonly packageOf?: (id: string) => string;
}

export interface Size {
  readonly bytes: number;
  /** Each file gzipped on its own, as a server sends it, then added up. */
  readonly gzip: number;
}

/** A set of files, and what its scripts and stylesheets weigh. */
export interface Load {
  readonly files: readonly string[];
  readonly js: Size;
  readonly css: Size;
}

export interface RouteReport {
  /** The full pattern: `/posts/:id`. */
  readonly pattern: string;
  /** What it loads beyond the first page: its lazy components' chunks, and what they import. */
  readonly adds: Load;
  /** Everything a visitor who opens it downloads: the first page's JavaScript and its own. */
  readonly js: Size;
}

export interface PackageShare {
  /** `app` for the app's own modules. */
  readonly name: string;
  /** Its part of the minified JavaScript the first page loads. */
  readonly bytes: number;
  /** That part as a fraction of the whole, 0 to 1. */
  readonly share: number;
}

export interface ModuleShare {
  readonly id: string;
  readonly package: string;
  readonly bytes: number;
  /** Whether the first page loads it, or only a route. */
  readonly initial: boolean;
}

/**
 * One authored module and what the compiler made of it, its companion included: the compiler may
 * move a module's code to `App.aw.tsx` and leave `App.tsx` re-exporting it (`AGENTS.md`).
 */
export interface EmittedModule {
  readonly path: string;
  /** Characters written. */
  readonly authored: number;
  /** Characters the compiler emitted, before the bundler minifies them. */
  readonly emitted: number;
  /** Its bytes in the minified bundle, in any file (`ModuleShare`). */
  readonly shipped: number;
}

export interface BuildReport {
  readonly initial: Load;
  readonly routes: readonly RouteReport[];
  /** The first page's JavaScript by package, largest first. What every page shares. */
  readonly packages: readonly PackageShare[];
  /** Every shipped module, largest first. */
  readonly modules: readonly ModuleShare[];
  /** The compiler's output for each of the app's modules, largest shipped first, with the totals. */
  readonly emitted: {
    readonly authored: number;
    readonly emitted: number;
    readonly shipped: number;
    readonly modules: readonly EmittedModule[];
  };
}

/** Builds the report from what the bundler wrote and what the compiler compiled. */
export function buildReport(input: ReportInput): BuildReport {
  const files = new Map(input.files.map((file) => [file.file, file]));
  const sizes = new Map<string, Size>();
  const sizeOf = (name: string): Size => {
    let size = sizes.get(name);
    if (size === undefined) {
      const contents = files.get(name)?.contents ?? '';
      const bytes = typeof contents === 'string' ? Buffer.from(contents) : contents;
      size = { bytes: bytes.length, gzip: bytes.length === 0 ? 0 : gzipSync(bytes).length };
      sizes.set(name, size);
    }
    return size;
  };
  const loadOf = (names: Iterable<string>): Load => {
    const list = [...names].filter((name) => files.has(name)).sort();
    return {
      files: list,
      js: total(list.filter(isScript).map(sizeOf)),
      css: total(list.filter(isStylesheet).map(sizeOf)),
    };
  };

  const initialFiles = closure(input.initial, files, new Set());
  const initial = loadOf(initialFiles);

  // Which files hold each module, to find a lazy component's chunk.
  const holders = new Map<string, string[]>();
  for (const file of input.files) {
    for (const module of file.modules ?? []) holders.set(module.id, [...holders.get(module.id) ?? [], file.file]);
  }
  const routes = Object.entries(input.project.routeLoads ?? {}).map(([pattern, keys]): RouteReport => {
    const starts = keys.flatMap((key) => {
      const module = input.project.routeComponents?.[key];
      return module === undefined ? [] : holders.get(module) ?? [];
    });
    const adds = loadOf(closure(starts, files, initialFiles));
    return { pattern, adds, js: total([initial.js, adds.js]) };
  });

  const packageOf = input.packageOf ?? nearestPackage;
  const modules = shippedModules(input.files, initialFiles, (id) => (id.startsWith('./') ? 'app' : packageOf(id)), sizeOf);
  const packages = new Map<string, number>();
  for (const module of modules) {
    if (module.initial) packages.set(module.package, (packages.get(module.package) ?? 0) + module.bytes);
  }
  const shared = [...packages.values()].reduce((sum, bytes) => sum + bytes, 0);

  const emitted = emittedModules(input.project, modules);

  return {
    initial,
    routes,
    packages: [...packages]
      .map(([name, bytes]) => ({ name, bytes, share: shared === 0 ? 0 : bytes / shared }))
      .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name)),
    modules,
    emitted: {
      authored: emitted.reduce((sum, module) => sum + module.authored, 0),
      emitted: emitted.reduce((sum, module) => sum + module.emitted, 0),
      shipped: emitted.reduce((sum, module) => sum + module.shipped, 0),
      modules: emitted,
    },
  };
}

/**
 * `./App.aw.tsx` → `./App.tsx`, `./App.aw.auwla` → `./App.auwla`: the module a companion belongs
 * to. A route module (`./Pages.aw-Board.tsx`, `features/routes/route-modules.ts`) counts with the
 * module it copies too.
 */
const COMPANION = /\.aw(?:-[\w$]+)?(\.[^./]+)$/;

/** Each authored module's output and shipped bytes, its companion's added in. */
function emittedModules(project: ReportInput['project'], shipped: readonly ModuleShare[]): EmittedModule[] {
  const shippedBytes = new Map(shipped.map((module) => [module.id, module.bytes]));
  const rows = new Map<string, { authored: number; emitted: number; shipped: number }>();
  for (const [path, code] of Object.entries(project.output)) {
    const owner = path.replace(COMPANION, '$1');
    const key = owner !== path && project.output[owner] !== undefined ? owner : path;
    const row = rows.get(key) ?? { authored: 0, emitted: 0, shipped: 0 };
    row.authored += project.authoredLengths[path] ?? 0;
    row.emitted += code.length;
    row.shipped += shippedBytes.get(path) ?? 0;
    rows.set(key, row);
  }
  return [...rows]
    .map(([path, row]) => ({ path, ...row }))
    .sort((a, b) => b.shipped - a.shipped || b.emitted - a.emitted || a.path.localeCompare(b.path));
}

/**
 * The files `starts` load with themselves, less those in `loaded`: their static imports, their
 * stylesheets, and what they import while they start (`BundleFile.startupImports`), since the page
 * waits for those too.
 */
function closure(starts: Iterable<string>, files: ReadonlyMap<string, BundleFile>, loaded: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  const pending = [...starts];
  while (pending.length > 0) {
    const name = pending.pop()!;
    if (found.has(name) || loaded.has(name)) continue;
    found.add(name);
    const file = files.get(name);
    if (file !== undefined) pending.push(...file.imports ?? [], ...file.css ?? [], ...startupImports(file));
  }
  return found;
}

/** `file.startupImports`, or read from its code once, when it has any `import()` at all. */
const startupRead = new WeakMap<BundleFile, readonly string[]>();
function startupImports(file: BundleFile): readonly string[] {
  if (file.startupImports !== undefined) return file.startupImports;
  if (file.dynamicImports?.length === 0 || !isScript(file.file)) return [];
  let found = startupRead.get(file);
  if (found === undefined) {
    const code = typeof file.contents === 'string' ? file.contents : new TextDecoder().decode(file.contents);
    found = importsOf(file.file, code).startupImports;
    startupRead.set(file, found);
  }
  return found;
}

/**
 * Each module's part of the files it is in: a file's real size shared out in the proportions its
 * modules report, since a bundler may count them before minifying. A file that names none is one
 * module of its own.
 */
function shippedModules(
  files: readonly BundleFile[],
  initial: ReadonlySet<string>,
  packageOf: (id: string) => string,
  sizeOf: (name: string) => Size,
): ModuleShare[] {
  const shares = new Map<string, ModuleShare>();
  for (const file of files) {
    if (!isScript(file.file)) continue;
    const size = sizeOf(file.file).bytes;
    const parts = file.modules !== undefined && file.modules.length > 0 ? file.modules : [{ id: file.file, bytes: size }];
    const counted = parts.reduce((sum, part) => sum + part.bytes, 0);
    for (const part of parts) {
      const bytes = counted === 0 ? 0 : (part.bytes * size) / counted;
      const known = shares.get(part.id);
      shares.set(part.id, {
        id: part.id,
        package: known?.package ?? (part.id === file.file ? '(unknown)' : packageOf(part.id)),
        bytes: (known?.bytes ?? 0) + bytes,
        initial: (known?.initial ?? false) || initial.has(file.file),
      });
    }
  }
  return [...shares.values()]
    .map((share) => ({ ...share, bytes: Math.round(share.bytes) }))
    .sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
}

function total(sizes: readonly Size[]): Size {
  return sizes.reduce((sum, size) => ({ bytes: sum.bytes + size.bytes, gzip: sum.gzip + size.gzip }), { bytes: 0, gzip: 0 });
}

function isScript(file: string): boolean {
  return /\.[cm]?js$/.test(file);
}

function isStylesheet(file: string): boolean {
  return file.endsWith('.css');
}

const packageNames = new Map<string, string>();

/**
 * The `name` of the nearest `package.json` above a module's file: `@auwla/runtime` for
 * `…/packages/runtime/dist/index.js`, wherever it is installed. A bundler's own module
 * (`\0vite/preload-helper`) has no file.
 */
function nearestPackage(id: string): string {
  if (!isAbsolute(id)) return '(bundler)';
  let directory = dirname(id);
  const visited: string[] = [];
  for (;;) {
    const known = packageNames.get(directory);
    if (known !== undefined) return remember(known);
    visited.push(directory);
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      try {
        const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name;
        // A folder's `package.json` may only set `type`: keep looking for one with a name.
        if (typeof name === 'string') return remember(name);
      } catch {
        // An unreadable manifest names nothing.
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return remember('(unknown)');
    directory = parent;
  }

  function remember(name: string): string {
    for (const folder of visited) packageNames.set(folder, name);
    return name;
  }
}

/**
 * The scripts and stylesheets a built page loads before anything else, as output paths: what
 * `<script src>` and `<link rel="stylesheet" | "modulepreload" href>` name. `base` is where the
 * output is served: `/`, `/app/`, or a CDN's `https://cdn.example.com/app/`. Any other full
 * address (a third party's script) is not the build's.
 */
export function pageFiles(html: string, base = '/'): string[] {
  const found: string[] = [];
  const add = (address: string) => {
    let path = address.split(/[?#]/)[0]!;
    if (base !== '' && path.startsWith(base)) path = path.slice(base.length);
    else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) return;
    else if (path.startsWith('./')) path = path.slice(2);
    else if (path.startsWith('/')) path = path.slice(1);
    if (path !== '' && !found.includes(path)) found.push(path);
  };
  for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
    const source = attribute(tag, 'src');
    if (source !== null) add(source);
  }
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const relation = attribute(tag, 'rel')?.toLowerCase().split(/\s+/) ?? [];
    const address = attribute(tag, 'href');
    if (address !== null && (relation.includes('stylesheet') || relation.includes('modulepreload'))) add(address);
  }
  return found;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match === null ? null : (match[1] ?? match[2] ?? match[3] ?? '');
}

/**
 * A bundler's output read the way Vite describes its chunks, for a bundler that doesn't (Bun):
 * the files a script imports, from its code, and its modules, from its source map. `idOf` names a
 * map's source, resolved against the map's folder, as `BundleFile.modules` does.
 */
export function readBundleFile(
  file: string,
  contents: string,
  map: string | undefined,
  idOf: (source: string) => string,
): BundleFile {
  if (!isScript(file)) return { file, contents };
  const { imports, dynamicImports, startupImports } = importsOf(file, contents);
  return {
    file,
    contents,
    imports,
    dynamicImports,
    startupImports,
    ...(map === undefined ? {} : { modules: modulesOf(map, file, contents, idOf) }),
  };
}

/**
 * The output files a script names in `import … from`, `export … from` and `import()`, and which of
 * its `import()` calls run while it starts (`runsAtStartup`).
 */
function importsOf(file: string, code: string): { imports: string[]; dynamicImports: string[]; startupImports: string[] } {
  const imports = new Set<string>();
  const dynamicImports = new Set<string>();
  const startupImports = new Set<string>();
  const target = (specifier: string): string | null => {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null;
    return posix.normalize(posix.join(posix.dirname(file), specifier));
  };
  const { program } = parse(code, { lang: 'js', sourceType: 'module' });
  walk(program, {
    enter(node, context) {
      if ((is.ImportDeclaration(node) || is.ExportNamedDeclaration(node) || is.ExportAllDeclaration(node))
        && node.source != null && typeof node.source.value === 'string') {
        const found = target(node.source.value);
        if (found !== null) imports.add(found);
      } else if (is.ImportExpression(node)) {
        const specifier = constantText(node.source);
        const found = specifier === null ? null : target(specifier);
        if (found === null) return;
        dynamicImports.add(found);
        if (runsAtStartup(context.ancestors())) startupImports.add(found);
      }
    },
  });
  return { imports: [...imports], dynamicImports: [...dynamicImports], startupImports: [...startupImports] };
}

/** `"./a.js"`, or `` `./a.js` `` as a minifier may write it; null for an address worked out at run time. */
function constantText(node: Node): string | null {
  if (is.Literal(node) && typeof node.value === 'string') return node.value;
  if (node.type !== 'TemplateLiteral') return null;
  const template = node as unknown as { expressions: readonly Node[]; quasis: readonly { value: { cooked: string | null } }[] };
  return template.expressions.length === 0 ? template.quasis[0]?.value.cooked ?? null : null;
}

/**
 * Whether an `import()` under `ancestors` (from the program down) runs while its module starts.
 * Outside every function it does. Inside one, only when that function runs then too: called on the
 * spot (`(() => import(…))()`), or handed to a call the module awaits while it starts, which is how
 * Vite writes a top-level `await import(…)`:
 *
 *     const page = await __vitePreload(() => import("./page.js"), deps);
 *
 * A function kept for later, such as a route's `moduleLoader: () => import(…)` or an event
 * listener, doesn't run while the module starts, and neither does what it imports.
 */
function runsAtStartup(ancestors: readonly Node[]): boolean {
  for (let index = ancestors.length - 1; index >= 0; index--) {
    const node = ancestors[index]!;
    // A class field's value is computed for each instance, later.
    if (node.type === 'PropertyDefinition' && !(node as { static?: boolean }).static) return false;
    if (!isFunction(node)) continue;
    // `(() => import(…))()`: the parentheses may be a node of their own.
    let child: Node = node;
    let at = index - 1;
    while (ancestors[at]?.type === 'ParenthesizedExpression') child = ancestors[at--]!;
    const parent = ancestors[at];
    if (parent === undefined || (parent.type !== 'CallExpression' && parent.type !== 'NewExpression')) return false;
    const call = parent as unknown as { callee: Node; arguments: readonly Node[] };
    if (call.callee !== child && !(call.arguments.includes(child) && awaited(ancestors, at))) return false;
    index = at;
  }
  return true;
}

/** Whether the expression at `ancestors[index]` is awaited within its statement. */
function awaited(ancestors: readonly Node[], index: number): boolean {
  for (let at = index - 1; at >= 0; at--) {
    const node = ancestors[at]!;
    if (node.type === 'AwaitExpression') return true;
    if (isFunction(node) || /Statement$|Declaration$|^Program$/.test(node.type)) return false;
  }
  return false;
}

function isFunction(node: Node): boolean {
  return node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration';
}

/**
 * How many characters of the script each source of its map produced: from each mapped segment to
 * the next, the last to the end of its line. What maps to nothing, and what comes before a line's
 * first segment, is the bundler's own code.
 */
function modulesOf(mapText: string, file: string, code: string, idOf: (source: string) => string): ModuleBytes[] {
  const map = JSON.parse(mapText) as { sources?: string[]; sourceRoot?: string; mappings?: string };
  const sources = (map.sources ?? []).map((source) => idOf(posix.join(posix.dirname(file), map.sourceRoot ?? '', source)));
  const counts = new Map<string, number>();
  const count = (id: string, characters: number) => counts.set(id, (counts.get(id) ?? 0) + characters);

  const widths = code.split('\n').map((line) => line.length + 1);
  const lines = decodeMappings(map.mappings ?? '');
  widths.forEach((width, line) => {
    const segments = lines[line] ?? [];
    count('(bundler)', Math.min(width, segments[0]?.[0] ?? width));
    segments.forEach((segment, index) => {
      const end = Math.min(width, segments[index + 1]?.[0] ?? width);
      const characters = Math.max(0, end - segment[0]!);
      count(segment.length >= 4 ? sources[segment[1]!] ?? '(bundler)' : '(bundler)', characters);
    });
  });
  return [...counts].filter(([, bytes]) => bytes > 0).map(([id, bytes]) => ({ id, bytes }));
}

/** `60 kB`, `60000` or `58.6 KiB`, as bytes. Null when it can't be read. */
export function parseSize(size: number | string): number | null {
  if (typeof size === 'number') return Number.isFinite(size) && size >= 0 ? size : null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(b|kb|kib|mb|mib)?\s*$/i.exec(size);
  if (match === null) return null;
  const unit = (match[2] ?? 'b').toLowerCase();
  const scale = { b: 1, kb: 1000, kib: 1024, mb: 1_000_000, mib: 1024 * 1024 }[unit]!;
  return Math.round(Number(match[1]) * scale);
}

/** Bytes as a reader takes them in: `812 B`, `41.2 kB`. */
export function formatSize(bytes: number): string {
  return bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(1)} kB`;
}

/** How much JavaScript a build may load, gzipped (`auwla({ budget })`, the command line's `--budget-*`). */
export interface BuildBudget {
  /** What the first page loads: `'60 kB'`, or bytes. */
  readonly initial?: number | string;
  /** What any route loads, with the first page's. */
  readonly route?: number | string;
  /** For a route by its full pattern, in place of `route`. */
  readonly routes?: Readonly<Record<string, number | string>>;
}

/**
 * The error that fails the build when the report loads more than the budget allows, or a budget
 * size that can't be read; null when it fits. `where` is where the budget was written, for the
 * message.
 */
export function checkBudget(report: BuildReport, budget: BuildBudget, where: string): Error | null {
  const over: string[] = [];
  const limit = (name: string, size: number | string | undefined): number | null => {
    if (size === undefined) return null;
    const bytes = parseSize(size);
    if (bytes === null) throw SETUP_ERRORS.unreadableBudget(name, String(size), where);
    return bytes;
  };
  try {
    const initial = limit('initial', budget.initial);
    if (initial !== null && report.initial.js.gzip > initial) {
      over.push(`the first page loads ${formatSize(report.initial.js.gzip)}, over ${formatSize(initial)}`);
    }
    const route = limit('route', budget.route);
    for (const entry of report.routes) {
      const own = budget.routes?.[entry.pattern];
      const allowed = own === undefined ? route : limit(`routes['${entry.pattern}']`, own);
      if (allowed !== null && entry.js.gzip > allowed) {
        over.push(`${entry.pattern} loads ${formatSize(entry.js.gzip)}, over ${formatSize(allowed)}`);
      }
    }
  } catch (error) {
    return error as Error;
  }
  if (over.length === 0) return null;
  const shown = over.length > 4 ? [...over.slice(0, 3), `${over.length - 3} more routes`] : over;
  return SETUP_ERRORS.overBudget(shown, where);
}

/** The report as lines for a tool's log: the loads first, then where the bytes come from. */
export function formatReport(report: BuildReport, top = 8): string[] {
  const lines = ['auwla: build report (JavaScript gzipped)'];
  const css = report.initial.css.gzip === 0 ? '' : `, CSS ${formatSize(report.initial.css.gzip)}`;
  lines.push(`  first page  ${formatSize(report.initial.js.gzip)} in ${count(report.initial.files.filter(isScript).length, 'script')}${css}`);
  const width = Math.max(0, ...report.routes.map((route) => route.pattern.length));
  for (const route of report.routes) {
    const adds = route.adds.js.gzip === 0 ? 'nothing more' : `+${formatSize(route.adds.js.gzip)}`;
    lines.push(`  ${route.pattern.padEnd(width)}  ${formatSize(route.js.gzip)} (${adds})`);
  }
  if (report.packages.length > 0) {
    const parts = report.packages.slice(0, top).map((entry) => `${entry.name} ${Math.round(entry.share * 100)}%`);
    lines.push(`  first page by package: ${parts.join(', ')}`);
  }
  const largest = report.emitted.modules.slice(0, top).filter((module) => module.shipped > 0);
  if (largest.length > 0) {
    const { authored, shipped } = report.emitted;
    lines.push(`  app code: ${formatSize(shipped)} minified from ${formatSize(authored)} written${times(shipped, authored)}; largest:`);
    for (const module of largest) {
      lines.push(`    ${module.path} ${formatSize(module.shipped)} from ${formatSize(module.authored)}${times(module.shipped, module.authored)}`);
    }
  }
  lines.push(`  full report: ${BUILD_REPORT_FILE}`);
  return lines;
}

function times(made: number, written: number): string {
  return written === 0 ? '' : ` (${(made / written).toFixed(1)}×)`;
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? '' : 's'}`;
}

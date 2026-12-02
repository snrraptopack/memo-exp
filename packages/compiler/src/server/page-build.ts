/**
 * Server pages in an application (`wiki/compiler/server.md`, "Server pages"): for each server
 * function module that returns `page(...)`, the generated modules both builds read.
 *
 * - The page module (`./.auwla/pages/<module>.tsx`, both builds): the pages' components
 *   (`pages.ts`).
 * - The handler, in the server build only: each call replaced by `createComponentPage(...)` with
 *   its contract.
 * - Its bindings module (`./.auwla/pages/<module>.bindings.ts`, browser): registers the
 *   components of the pages that can change by themselves.
 * - The browser's table (`./.auwla/page-bindings.ts`, both builds), which the facades import
 *   as `virtual:auwla/page-bindings`: each page's contract key, and a lazy import of its
 *   bindings module. With `page-hydration.ts`, which the browser's entry imports so that pages
 *   the server rendered into the document are bound before it mounts.
 *
 * What the browser gets is decided here, per page, from the modules the page reaches: a page
 * with no event handler, ref, spread, `$effect` or `$cleanup` among them, and no package, gets
 * plain HTML. Any other gets its component and the inputs `page-inputs.ts` finds.
 */
import { walk, parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { CompileError, codeFrame, locate } from '../core/diagnostics';
import { stylesheetResolver } from '../core/assets/stylesheets';
import { languageExtensions, languageOf, moduleText, type SourceLanguage, type SourceStylesheet } from '../core/parse/languages';
import { importCandidates, isStylesheet, relativeModule } from '../core/resolve/imports';
import { isSourcePath } from '../project/collect';
import type { ProjectHost } from '../project/host';
import { pageInputPaths } from './page-inputs';
import { extractPages, type PageContract } from './pages';

export const PAGES = {
  folder: './.auwla/pages/',
  table: './.auwla/page-bindings.ts',
  hydration: './.auwla/page-hydration.ts',
} as const;

/** The generated text of one server function module's pages. */
export interface ModulePages {
  /** The handler module's project path, and its server build's text. */
  readonly handlerPath: string;
  readonly handler: string;
  readonly modulePath: string;
  /** The page module: every page, for the server. */
  readonly module: string;
  /** The browser's copy: only the pages it binds. A page that cannot change sends no code. */
  readonly clientModule: string;
  /** Present when one of its pages can change by itself. */
  readonly bindingsPath?: string;
  readonly bindings?: string;
  readonly entries: readonly { readonly id: string; readonly key: string; readonly interactive: boolean }[];
  /**
   * The project modules holding markup that the browser loads for this module's interactive pages:
   * their components, wherever they are. The browser may load these from the server folder, and
   * nothing else from it (`application.ts`, `checkServerOnly`).
   */
  readonly browserComponents: readonly string[];
  /** The packages those components import, where they are written: the browser loads them too. */
  readonly browserPackages: readonly PagePackage[];
}

/** A package a page's component imports, where the import is written. */
export interface PagePackage {
  readonly path: string;
  readonly specifier: string;
  readonly line: number;
  readonly column: number;
  /** The import's line quoted, for the warning (`application.ts`, `pageWarnings`). */
  readonly frame?: string | undefined;
}

export interface PageBuildContext {
  readonly host: ProjectHost;
  readonly languages: readonly SourceLanguage[] | undefined;
  /** `#server/<rest>` as a project path, or false. */
  readonly serverModule: (rest: string) => Promise<string | false>;
}

/**
 * The pages of one server function module, or null when it has none. `base` is the module's
 * path inside the functions folder, without its extension (`boards`).
 */
export async function modulePages(context: PageBuildContext, path: string, text: string, base: string, hasMarkup: boolean): Promise<ModulePages | null> {
  const modulePath = `${PAGES.folder}${base}.tsx`;
  const pageImports = await frameworkPageImports(context, path, text);
  // A source language's module (`.auwla`) is read as its TSX; the handler is still written back
  // in the language (`extractPages`, `authored`).
  const ownLanguage = languageExtensions(context.languages).some((extension) => path.endsWith(extension));
  const tsx = moduleText(path, text, context.languages);
  const extraction = extractPages(path, tsx.text, modulePath, (source, imported) => pageImports.has(`${source}\0${imported}`),
    ownLanguage ? { text, origin: tsx.origin } : undefined);
  if (extraction === null) {
    if (!hasMarkup) return null;
    const explanation = {
      what: 'This server function module has markup that isn\'t inside `page(…)`',
      why: 'A server function sends data, and markup becomes a page only through `page()`, which renders it on the server and sends the browser just what it needs.',
      fix: 'Return the markup wrapped in `page(…)`, imported from your `define` module.',
      example: { before: 'return <Board items={items} />;', after: 'return page(<Board items={items} />);' },
      code: 'AW-S005',
    };
    const jsx = firstJsx(tsx.text);
    throw jsx === undefined
      ? new CompileError(explanation, path)
      : CompileError.at(explanation, path, text, tsx.origin.original(jsx));
  }

  // The handler module's own `<style>` blocks style the JSX it wrote, which moved into the page.
  const handlerStyles = tsx.stylesheet === undefined ? [] : [await stylesheetText(context, path, tsx.stylesheet.code, new Map([[path, text]]))];

  const contracts = new Map<string, PageContract>();
  const entries: { id: string; key: string; interactive: boolean }[] = [];
  const browserComponents = new Set<string>();
  const browserPackages = new Map<string, PagePackage>();
  for (const page of extraction.pages) {
    // Each page by what it reaches: a denial page beside a board is still plain HTML.
    const sources = await reachableSources(context, modulePath, extraction.moduleFor([page.id]));
    const interactive = sources.external || [...sources.programs.values()].some(changesByItself);
    if (interactive) {
      for (const [file, program] of sources.programs) {
        if (file !== modulePath && holdsMarkup(program)) browserComponents.add(file);
      }
      for (const found of sources.packages) {
        if (browserComponents.has(found.path)) browserPackages.set(`${found.path}\0${found.specifier}`, found);
      }
    }
    const fingerprint = [...sources.texts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, source]) => `${file}\n${source}`).join('\0');
    const key = hash(`${page.id}\0${fingerprint}`);
    const paths = interactive
      ? pageInputPaths({ program: (file) => sources.programs.get(file), resolve: (specifier, importer) => sources.resolutions.get(`${importer}\0${specifier}`) },
        modulePath, page.component, page.captures.length)
      : [];
    // The page's CSS travels with its HTML, so a page that ships no code still arrives styled.
    const styles = [...handlerStyles, ...sources.styles].filter((css) => css.trim() !== '');
    contracts.set(page.id, { key, browser: interactive ? 'bindings' : 'none', paths, ...(styles.length > 0 ? { styles } : {}) });
    entries.push({ id: page.id, key, interactive });
  }

  const bindingsPath = `${PAGES.folder}${base}.bindings.ts`;
  const registered = extraction.pages.filter((page) => contracts.get(page.id)!.browser === 'bindings');
  const bindings = registered.length === 0 ? undefined : [
    "import { registerPageComponent } from '@auwla/runtime';",
    `import { ${registered.map((page) => page.component).join(', ')} } from ${JSON.stringify(relativeModule(bindingsPath, modulePath))};`,
    ...registered.map((page) => `registerPageComponent(${JSON.stringify(contracts.get(page.id)!.key)}, ${page.component});`),
    '',
  ].join('\n');
  return {
    handlerPath: path,
    handler: extraction.handler(contracts),
    modulePath,
    module: extraction.module,
    clientModule: extraction.moduleFor(registered.map((page) => page.id)),
    ...(bindings === undefined ? {} : { bindingsPath, bindings }),
    entries,
    browserComponents: [...browserComponents],
    browserPackages: [...browserPackages.values()],
  };
}

/**
 * The browser's table of pages (`side: 'client'`), or the server's, which loads nothing: the
 * server checks a page's identity and renders it itself.
 */
export function pageTable(pages: readonly ModulePages[], side: 'client' | 'server'): string {
  const rows = pages.flatMap((module) => module.entries.map((entry) => {
    const load = side === 'client' && entry.interactive && module.bindingsPath !== undefined
      ? `() => import(${JSON.stringify(relativeModule(PAGES.table, module.bindingsPath))})`
      : 'null';
    return `  ${JSON.stringify(entry.id)}: { key: ${JSON.stringify(entry.key)}, load: ${load} },`;
  }));
  const hydration = side === 'server' ? 'export async function preparePageHydration() {}' : `/**
 * Pages the server rendered into the document arrive as source snapshots: their bindings load
 * before the entry mounts, so the first client render can bind them.
 */
export async function preparePageHydration() {
  const pending = [];
  const visit = (value) => {
    if (value === null || typeof value !== 'object') return;
    if (value.$aw === 'page' && value.version === 1) {
      const loading = loadPageBinding(value.id, value.binding?.key);
      if (loading !== undefined) pending.push(loading);
      return;
    }
    for (const item of Object.values(value)) visit(item);
  };
  for (const script of document.querySelectorAll('script[type="application/aw+json"]')) {
    const payload = JSON.parse(script.textContent || 'null');
    for (const record of payload?.state?.sources ?? payload?.sources ?? []) {
      if (record.contractId === 'aw-fetch/v1:page:1' && record.snapshot?.status === 'success') visit(record.snapshot.data);
    }
  }
  await Promise.all(pending);
}`;
  return `/** Generated: the server pages of this application (\`wiki/compiler/server.md\`, "Server pages"). */
const pages = {
${rows.join('\n')}
};
const loaded = new Map();

/** A page's bindings, loaded once per contract; an unknown or stale contract is an error. */
export function loadPageBinding(id, key) {
  const page = Object.hasOwn(pages, id) ? pages[id] : undefined;
  if (page === undefined || (key !== undefined && key !== page.key)) throw new Error('auwla: unknown or stale page binding contract');
  if (key === undefined || page.load === null || loaded.get(key) === true) return undefined;
  if (loaded.has(key)) return loaded.get(key);
  const pending = page.load().then(() => { loaded.set(key, true); }, (error) => { loaded.delete(key); throw error; });
  loaded.set(key, pending);
  return pending;
}

${hydration}
`;
}

/** The module the browser's entry imports, so it mounts after the document's pages are bound. */
export const PAGE_HYDRATION = "import { preparePageHydration } from './page-bindings';\nawait preparePageHydration();\n";

/**
 * Every `source\0imported` pair of the module's imports that names `@auwla/server`'s
 * `page`: directly, or through modules of the project that re-export it.
 */
async function frameworkPageImports(context: PageBuildContext, path: string, text: string): Promise<Set<string>> {
  const found = new Set<string>();
  const program = parseModule(context, path, text)?.body;
  if (program === undefined) return found;
  for (const statement of program) {
    if (!is.ImportDeclaration(statement) || statement.importKind === 'type') continue;
    for (const specifier of statement.specifiers) {
      if (!is.ImportSpecifier(specifier)) continue;
      const imported = exportName(specifier.imported);
      const source = String(statement.source.value);
      if (await namesPage(context, source, imported, path, new Set())) found.add(`${source}\0${imported}`);
    }
  }
  return found;
}

/** Whether `imported` of `source`, imported by `importer`, is the framework's `page`. */
async function namesPage(context: PageBuildContext, source: string, imported: string, importer: string, seen: Set<string>): Promise<boolean> {
  if (source === '@auwla/server') return imported === 'page';
  const file = await projectModule(context, source, importer);
  if (file === null || seen.has(`${file}\0${imported}`)) return false;
  seen.add(`${file}\0${imported}`);
  const text = await context.host.readFile(file);
  const program = text === undefined ? undefined : parseModule(context, file, text)?.body;
  if (program === undefined) return false;
  for (const statement of program) {
    if (!is.ExportNamedDeclaration(statement)) continue;
    for (const specifier of statement.specifiers) {
      if (!is.ExportSpecifier(specifier) || exportName(specifier.exported) !== imported) continue;
      const local = exportName(specifier.local);
      // `export { page } from '…'`
      if (statement.source != null) return namesPage(context, String(statement.source.value), local, file, seen);
      // `import { page } from '…'; export { page };`
      for (const other of program) {
        if (!is.ImportDeclaration(other)) continue;
        const dependency = other.specifiers.find((entry) => entry.local.name === local);
        if (dependency !== undefined && is.ImportSpecifier(dependency)) {
          return namesPage(context, String(other.source.value), exportName(dependency.imported), file, seen);
        }
      }
    }
  }
  return false;
}

interface PageSourceSet {
  readonly programs: Map<string, readonly Node[]>;
  readonly texts: Map<string, string>;
  readonly resolutions: Map<string, string>;
  /** The CSS of the reached modules' `<style>` blocks, in the order they were reached. */
  readonly styles: string[];
  /** A package outside the project is reached: what it does is unknown. */
  external: boolean;
  /** Each package import of the reached modules, where it is written. */
  readonly packages: PagePackage[];
}

/** The project modules a page module reaches through its imports, parsed, with their CSS. */
async function reachableSources(context: PageBuildContext, start: string, startText: string): Promise<PageSourceSet> {
  const set: PageSourceSet = { programs: new Map(), texts: new Map(), resolutions: new Map(), styles: [], external: false, packages: [] };
  const stylesheets: [string, SourceStylesheet['code']][] = [];
  const work: [string, string][] = [[start, startText]];
  while (work.length > 0) {
    const [path, text] = work.pop()!;
    if (set.programs.has(path)) continue;
    const parsed = parseModule(context, path, text);
    if (parsed === null) continue;
    const program = parsed.body;
    if (parsed.stylesheet !== undefined) stylesheets.push([path, parsed.stylesheet.code]);
    set.programs.set(path, program);
    set.texts.set(path, text);
    for (const statement of program) {
      const source = (is.ImportDeclaration(statement) || is.ExportNamedDeclaration(statement) || is.ExportAllDeclaration(statement))
        ? statement.source : null;
      if (source == null) continue;
      if ((is.ImportDeclaration(statement) && statement.importKind === 'type')) continue;
      const specifier = String(source.value);
      if (specifier.startsWith('@auwla/') || isStylesheet(specifier)) continue;
      const file = await projectModule(context, specifier, path);
      if (file === null) {
        if (specifier.startsWith('.')) continue;
        if (specifier.startsWith('#') || specifier.startsWith('virtual:')) {
          // A generated module (`#server-functions`): its data settles in the browser.
          set.external = true;
          continue;
        }
        const place = parsed.at(statement.start);
        set.packages.push({ path, specifier, ...place, frame: codeFrame(text, place.line, place.column, 1) });
        if (packageMayChangePage(program, statement)) set.external = true;
        continue;
      }
      set.resolutions.set(`${path}\0${specifier}`, file);
      const dependency = await context.host.readFile(file);
      if (dependency !== undefined) work.push([file, dependency]);
    }
  }
  for (const [path, code] of stylesheets) set.styles.push(await stylesheetText(context, path, code, set.texts));
  return set;
}

/**
 * A language module's CSS (`core/parse/languages.ts`): static text, or a recipe whose
 * `@use("./shared.auwla", "id")` reads other modules' named blocks. Those are read as sources
 * only, as the project reads them (`project/style-sources.ts`), and never followed as code.
 */
async function stylesheetText(context: PageBuildContext, path: string, code: SourceStylesheet['code'], known: ReadonlyMap<string, string>): Promise<string> {
  if (typeof code === 'string') return code;
  const texts = new Map(known);
  const pending: [string, SourceStylesheet['code']][] = [[path, code]];
  while (pending.length > 0) {
    const [importer, recipe] = pending.pop()!;
    if (typeof recipe === 'string') continue;
    for (const specifier of recipe.dependencies) {
      const file = await projectModule(context, specifier, importer);
      if (file === null || texts.has(file)) continue;
      const text = await context.host.readFile(file);
      if (text === undefined) continue;
      texts.set(file, text);
      const nested = languageOf(file, context.languages)?.toTsx(text, file).stylesheet;
      if (nested !== undefined) pending.push([file, nested]);
    }
  }
  return code.render(stylesheetResolver(Object.fromEntries(texts), { languages: context.languages }));
}

/** The project path of a project module `specifier` names from `importer`, or null. */
async function projectModule(context: PageBuildContext, specifier: string, importer: string): Promise<string | null> {
  if (specifier.startsWith('#server/')) {
    const file = await context.serverModule(specifier.slice('#server/'.length));
    return file === false ? null : file;
  }
  if (specifier.startsWith('.')) {
    for (const candidate of importCandidates(specifier, importer, languageExtensions(context.languages)) ?? []) {
      if (isSourcePath(candidate, context.languages) && await context.host.readFile(candidate) !== undefined) return candidate;
    }
    return null;
  }
  // A native package resolves to its source in the project (`project/packages/native.ts`).
  const resolved = await context.host.resolve?.(specifier, importer);
  return typeof resolved === 'string' && isSourcePath(resolved, context.languages) ? resolved : null;
}

interface ParsedModule {
  readonly body: readonly Node[];
  readonly stylesheet?: SourceStylesheet;
  /** Where an offset of the parsed text is in the authored module. */
  at(offset: number): { line: number; column: number };
}

function parseModule(context: PageBuildContext, path: string, authored: string): ParsedModule | null {
  const { text, lang, stylesheet, origin } = moduleText(path, authored, context.languages);
  const { program, diagnostics } = parse(text, { lang, sourceType: 'module' });
  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) return null;
  return {
    body: program.body as Node[],
    ...(stylesheet === undefined ? {} : { stylesheet }),
    at: (offset) => locate(authored, origin.original(offset)),
  };
}

/** Whether a module installs something that runs after the page is shown. */
function changesByItself(program: readonly Node[]): boolean {
  let found = false;
  for (const statement of program) {
    walk(statement, {
      enter(node, context) {
        if (found) {
          context.stop();
          return;
        }
        if (is.JSXAttribute(node) && is.JSXIdentifier(node.name) && (node.name.name === 'ref' || /^on[A-Z]/.test(node.name.name))) found = true;
        else if (is.JSXSpreadAttribute(node)) found = true;
        else if (is.CallExpression(node) && is.Identifier(node.callee) && (node.callee.name === '$effect' || node.callee.name === '$cleanup')) found = true;
      },
    });
    if (found) return true;
  }
  return false;
}

/**
 * Whether a package import may make the page change by itself. A function of it called while
 * rendering leaves only its result in the HTML; one used in a handler, a ref or an effect makes
 * the page interactive anyway (`changesByItself`). What it does is unknown when it is rendered as
 * a component, handed on as a value in markup (`as={Icon}`), imported for its effects (which may
 * define custom elements), or re-exported.
 */
function packageMayChangePage(program: readonly Node[], statement: Node): boolean {
  if (!is.ImportDeclaration(statement)) return true;
  if (statement.importKind === 'type') return false;
  const locals = new Set(statement.specifiers
    .filter((specifier) => !(is.ImportSpecifier(specifier) && specifier.importKind === 'type'))
    .map((specifier) => specifier.local.name));
  if (statement.specifiers.length === 0) return true;
  if (locals.size === 0) return false;
  let found = false;
  for (const node of program) {
    walk(node, {
      enter(child, context) {
        if (found) {
          context.stop();
          return;
        }
        // `<Chart />`, `<UI.Button />`: the tag's first name.
        if (is.JSXOpeningElement(child)) {
          let name: Node = child.name;
          while (is.JSXMemberExpression(name)) name = name.object;
          if (is.JSXIdentifier(name) && locals.has(name.name)) found = true;
        }
        // `as={Icon}`, `{Icon}`: the value itself, which other code may render.
        if (is.JSXExpressionContainer(child) && is.Identifier(child.expression) && locals.has(child.expression.name)) found = true;
      },
    });
    if (found) return true;
  }
  return false;
}

/** Whether a module holds markup: it defines components, not data or services. */
function holdsMarkup(program: readonly Node[]): boolean {
  let found = false;
  for (const statement of program) {
    walk(statement, {
      enter(node, context) {
        if (is.JSXElement(node) || is.JSXFragment(node)) {
          found = true;
          context.stop();
        }
      },
    });
    if (found) return true;
  }
  return false;
}

function exportName(node: Node): string {
  return is.Identifier(node) ? node.name : String((node as { value?: unknown }).value);
}

/** A short, stable fingerprint of a page and the modules it reaches. */
function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** The offset of the first JSX element or fragment in `text`, for an error about markup. */
function firstJsx(text: string): number | undefined {
  const { program } = parse(text, { lang: 'tsx', sourceType: 'module' });
  let found: number | undefined;
  walk(program, {
    enter(node, context) {
      if (found !== undefined) { context.stop(); return; }
      if (is.JSXElement(node) || is.JSXFragment(node)) found = node.start;
    },
  });
  return found;
}

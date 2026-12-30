/**
 * What a compiled module of the app imports, as the Lynx bundle needs it.
 *
 * The parser says what is an import. An app may well show one in its text: `<code>"import('react')"</code>`.
 */
import { parse, walk } from 'yuku';

/** The compiler's entry for a page that the server wrote (`createApplication`). A native page has no server HTML. */
const HYDRATION = '@auwla/runtime/hydrate';

/** A piece of the code, and what takes its place. */
interface Change {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * `code` without what adopts the server's HTML, which a native page has none of, and with another specifier for each
 * module that `specifierFor` has one for: a picture is not where the compiled module now is.
 */
export function withNativeImports(code: string, specifierFor: (specifier: string) => string | undefined): string {
  const { program } = parse(code, { lang: 'ts', sourceType: 'module' });
  const changes: Change[] = [];
  const pointTo = ({ value, start, end }: { readonly value: string; readonly start: number; readonly end: number }) => {
    const specifier = specifierFor(value);
    if (specifier !== undefined) {
      changes.push({ start, end, text: JSON.stringify(specifier) });
    }
  };
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') {
      continue;
    }
    const { source } = node;
    if (source === null || source === undefined) {
      continue;
    }
    if (source.value === HYDRATION && node.type === 'ImportDeclaration' && node.specifiers.length === 0) {
      changes.push({ start: node.start, end: afterLine(code, node.end), text: '' });
      continue;
    }
    pointTo(source);
  }
  if (IMPORTS_LATER.test(code)) {
    walk(program, {
      ImportExpression: ({ source }) => {
        if (source.type === 'Literal' && typeof source.value === 'string') {
          pointTo({ value: source.value, start: source.start, end: source.end });
        }
      },
    });
  }
  return changed(code, changes);
}

/** The specifiers of what `code` imports only to have it run: `import './theme.auwla'`, `import 'swiper/css'`. */
export function importsToRun(code: string): string[] {
  return parse(code, { lang: 'ts', sourceType: 'module' }).program.body.flatMap((node) => (
    node.type === 'ImportDeclaration' && node.specifiers.length === 0 ? [node.source.value] : []
  ));
}

/** The specifiers of all that `code` imports, or passes on from others (`export * from './Row.auwla'`), in their order. */
export function importedBy(code: string): string[] {
  return parse(code, { lang: 'ts', sourceType: 'module' }).program.body.flatMap((node) => {
    if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') {
      return [];
    }
    return node.source === null || node.source === undefined ? [] : [node.source.value];
  });
}

/** The specifiers of all that a compiled module brings into the app, in their order: what it imports, then the pages it loads. */
export function broughtBy(code: string): string[] {
  return [...importedBy(code), ...[...code.matchAll(LOADER)].map(([, , specifier]) => JSON.parse(specifier!) as string)];
}

/** `import('./later.ts')`, or something that looks like it: whether the code is worth a walk. */
const IMPORTS_LATER = /\bimport\s*\(/;

/** How the compiler writes the loading of a page's module (`moduleLoader`). */
const LOADER = /componentKey: ("[^"]+"), moduleLoader: \(\) => import\(("[^"]+")\)\.then\(\(m\) => \[m\[("[^"]+")\]\]\)/g;

/** The statement of a compiled module that waits for the first pages, or for their data as well. */
const WAITS_FOR_FIRST_PAGES = /\bawait\b[^]*\$prepareInitialRoute(?:Modules)?\(\)/;

/**
 * The route table loads each page's module with `import()` when the page is first shown, so a
 * browser downloads only the pages a visitor opens (the compiler's lazy route chunks,
 * `moduleLoader`), and the app's module waits with a top-level `await` for the pages the first
 * address shows (`prepareInitialRouteModules`). Neither suits a Lynx bundle: it is one file per
 * thread, which holds every page already, and Lynx's main thread can load no chunk and runs no
 * module that waits at its top level.
 *
 * An app with a `$routed` waits there for the first page's data too (`prepareInitialRoute`). Its
 * native page does that before it mounts the app (`lynx/pages/first-page.ts`).
 *
 * So here every page loads with the app. Each `import("./Page.auwla")` becomes a static import of
 * the same module; its component is registered with the router at once, under the key the route
 * table names it by (`registerRouteComponent`), so any first address finds its page ready; and
 * each loader hands the router the component it already has.
 *
 * The pages come after all that the module imports itself. In a browser they are loaded later too, and their styles
 * win over the app's where both weigh the same.
 *
 * An `import()` that the app itself has stays. Its module is in the bundle, and runs when it is first asked for
 * (`dynamicImportMode`, `native-build.ts`).
 */
export function loadPagesWithTheApp(code: string): string {
  if (!IMPORTS_LATER.test(code) && !code.includes('$prepareInitialRoute')) {
    return code;
  }
  const { program } = parse(code, { lang: 'ts', sourceType: 'module' });
  /** Whether the path of each `import()` is written out, by where it starts. */
  const loads = new Map<number, boolean>();
  walk(program, { ImportExpression: ({ start, source }) => { loads.set(start, source.type === 'Literal'); } });

  const imports: string[] = [];
  const registrations: string[] = [];
  const changes: Change[] = [];
  for (const { 0: loader, 1: key, 2: specifier, 3: exportName, index } of code.matchAll(LOADER)) {
    if (!loads.delete(index + loader.indexOf('import('))) {
      continue;
    }
    const local = `__awPage${imports.length}`;
    imports.push(`import * as ${local} from ${specifier};`);
    registrations.push(`__awRegisterRoute(${key}, ${local}[${exportName}]);`);
    changes.push({ start: index, end: index + loader.length, text: `componentKey: ${key}, moduleLoader: () => Promise.resolve([${local}[${exportName}]])` });
  }
  for (const [start, isWrittenOut] of loads) {
    if (code.slice(0, start).endsWith('moduleLoader: () => ')) {
      throw new Error('auwla: a compiled module loads a page with import() in a way the native build does not know.');
    }
    if (!isWrittenOut) {
      throw new Error("auwla: a native app has every module in one file, so an import() has to name its own: import('./later.ts'), not import(path).");
    }
  }

  // Where the module waited for the first pages, it now registers every page. A module that loads
  // pages always waits for the first ones; without that statement the compiler's output has changed
  // shape, and the bundle would not register its pages.
  const wait = program.body.find((node) => node.type === 'ExpressionStatement' && WAITS_FOR_FIRST_PAGES.test(code.slice(node.start, node.end)));
  if (wait !== undefined) {
    changes.push({ start: wait.start, end: afterLine(code, wait.end), text: registrations.map((line) => `${line}\n`).join('') });
  } else if (imports.length > 0) {
    throw new Error('auwla: a compiled module loads its pages without waiting for the first ones, which the native build does not know.');
  }
  const loaded = changed(code, changes);
  return imports.length === 0 ? loaded : [
    loaded,
    "import { registerRouteComponent as __awRegisterRoute } from '@auwla/router/internal';",
    ...imports,
    '',
  ].join('\n');
}

/** Where the line ends that `at` is on, if nothing more is on it. */
function afterLine(code: string, at: number): number {
  return code[at] === '\n' ? at + 1 : at;
}

function changed(code: string, changes: readonly Change[]): string {
  let result = '';
  let done = 0;
  for (const { start, end, text } of [...changes].sort((one, other) => one.start - other.start)) {
    result += code.slice(done, start) + text;
    done = end;
  }
  return result + code.slice(done);
}

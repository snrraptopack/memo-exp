/**
 * Builds the devtools into one file, with a copy of the runtime that is theirs alone (`wiki/devtools.md`).
 *
 * The runtime keeps some things once for the whole page: how deep it is in the app's listeners, when something was last
 * written, which objects other code may have changed. Devtools that share them with the app take part in its updates. And
 * devtools compiled along with the app take part in what the compiler concludes about the app. So neither is shared: only
 * `@auwla/runtime/hot`, the page's own records, stays an import.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { compileModules } from '@auwla/compiler';
import { rolldown, type Plugin } from 'rolldown';

const SOURCE = resolve(import.meta.dir, '../src');
const RUNTIME = resolve(import.meta.dir, '../../runtime/dist/index.js');
const PAGE_RECORDS = '@auwla/runtime/hot';
const PREFIX = '\0devtools:';

/**
 * The devtools' modules by path (`./index.ts`). Only the `.tsx` ones are Auwla's. The others go through every note of the
 * page, and nothing in them is state: they stay the JavaScript they are, which costs least.
 */
function devtoolsSources(): ReadonlyMap<string, string> {
  const modules = readdirSync(SOURCE).map((file) => [`./${file}`, readFileSync(join(SOURCE, file), 'utf8')] as const);
  const components = Object.fromEntries(modules.filter(([path]) => path.endsWith('.tsx')));

  return new Map([
    ...modules,
    ...Object.entries(compileModules(components, { entries: Object.keys(components), runtimePath: '@auwla/runtime' })),
  ]);
}

function devtoolsModules(modules: ReadonlyMap<string, string>): Plugin {
  const find = (path: string) => ['', '.ts', '.tsx'].map((extension) => path + extension).find((name) => modules.has(name));

  return {
    name: 'auwla-devtools',
    resolveId(specifier, importer) {
      if (specifier === PAGE_RECORDS) return { id: specifier, external: true };
      if (specifier === '@auwla/runtime') return RUNTIME;
      const own = importer === undefined || importer.startsWith(PREFIX) ? find(specifier) : undefined;
      return own === undefined ? null : PREFIX + own;
    },
    load(id) {
      const code = id.startsWith(PREFIX) ? modules.get(id.slice(PREFIX.length)) : undefined;
      return code === undefined ? null : { code, moduleType: 'ts' };
    },
  };
}

/** Write the devtools to `file`. */
export async function bundleDevtools(file: string, minify = true): Promise<void> {
  const bundle = await rolldown({
    input: './index.ts',
    plugins: [devtoolsModules(devtoolsSources())],
    platform: 'browser',
    transform: {
      target: 'es2022',
      // Their runtime is a finished app's: it looks for no mistakes of its author.
      define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    },
  });

  await bundle.write({ dir: dirname(file), entryFileNames: file.slice(dirname(file).length + 1), format: 'esm', minify });
  await bundle.close();
}

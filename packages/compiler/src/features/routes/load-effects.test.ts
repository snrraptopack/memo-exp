/**
 * What modules do as they load (`load-effects.ts`): which imports a page's copy of a route module
 * may leave out, and what it imports in their place. What a copy then prints is in
 * `route-modules.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseModule } from '../../core/parse';
import { resolve } from '../../core/resolve';
import type { CompileModulesOptions } from '../../options';
import { frameworkQuiet, loadEffects } from './load-effects';

/**
 * `target`'s droppable imports, by specifier, each with what a copy imports in its place, marked
 * ` with …` when that import has attributes.
 */
function droppable(modules: Record<string, string>, target: string, options: CompileModulesOptions = {}): Record<string, readonly string[]> {
  const resolved = resolve(Object.entries(modules).map(([path, source]) => parseModule(path, source)), options).modules;
  const found = loadEffects(resolved, options).droppableImports(resolved.find((entry) => entry.path === target)!.module);
  return Object.fromEntries([...found].map(([specifier, instead]) => [specifier, instead.map((entry) => entry.attributes.length === 0
    ? entry.specifier
    : `${entry.specifier} with ${entry.attributes.map((attribute) => `${(attribute.key as { name?: string }).name}: ${attribute.value.value}`).join(', ')}`)]));
}

/** Whether a copy may pass through `./m.tsx`, holding `source` and importing `config` from `./config.tsx`. */
function quiet(source: string): boolean {
  return './m' in droppable({
    './config.tsx': 'export const config = { flag: 1, list: [] };',
    './m.tsx': `import { config } from './config';\n${source}`,
    './t.tsx': "import './m';",
  }, './t.tsx');
}

describe('a module that only declares', () => {
  it.each([
    ['declares functions, types and literal constants', "export function f() { return config.flag; }\nexport type T = string;\nexport const TITLE = 'Desk';"],
    ['computes with literals', "export const limit = 2 * 3 + 1;\nexport const label = `${2 * 3} items`;\nexport const none = undefined ?? NaN;"],
    ['holds objects and lists of its own', "export const empty = { title: '', tags: [] as string[] } as const;\nexport const list = [config, 1];"],
    ['reads its own names once they hold their values', "const TITLE = 'Desk';\nexport const titles = [TITLE, early];\nfunction early() { return 1; }"],
    ['declares a class with quiet static fields', 'export class Store { static size = 0; read() { return config.flag; } }'],
    ['extends a class it declared above', 'class Base {}\nexport class Tool extends Base {}'],
  ])('%s', (_name, source) => {
    expect(quiet(source)).toBe(true);
  });

  it('is passed through on a cycle when none of the cycle reads an import as it loads', () => {
    expect(droppable({
      './a.tsx': "import { b } from './b';\nexport function a() { return b(); }",
      './b.tsx': "import { a } from './a';\nexport function b() { return a(); }",
      './t.tsx': "import { a } from './a';",
    }, './t.tsx')).toEqual({ './a': [] });
  });
});

describe('a module that does something as it loads', () => {
  it.each([
    ['runs a statement', "console.log('loaded');"],
    ['calls a function of its own', 'function setup() { return 1; }\nexport const value = setup();'],
    ['reads a property, which may run a getter', 'export const flag = config.flag;'],
    ['spreads an object, which runs its getters', 'export const copied = { ...config };'],
    ['turns an object into text', 'export const label = `${config}`;'],
    ['turns an object into a number', 'export const count = +config;'],
    ['destructures an object, which runs its getters', 'export const { flag } = config;'],
    ['destructures a list, which runs its iterator', 'export const [first] = config;'],
    // A program or a polyfill may replace a built-in while it runs: the compiler's own proves
    // nothing. The bundler keeps these calls too.
    ['makes a built-in, which a program may have replaced', "export const format = new Intl.NumberFormat('en-GB');"],
    ['calls a built-in, which a program may have replaced', "export const tags = Object.freeze(['a']);"],
    ['reads a built-in, which a program may have replaced', 'export const limit = Math.PI * 2;'],
    ['computes with a BigInt, which can throw', 'export const big = 1n + 1;'],
    ['reads a global that may not exist', 'export const width = window.innerWidth;'],
    ['has a static block', 'export class Store { static { config.flag = 2; } }'],
    ['reads a constant before it holds its value, which throws', "export const titles = [TITLE];\nconst TITLE = 'Desk';"],
    ['reads a class before it is declared, which throws', 'export const stores = [Store];\nclass Store {}'],
    ['reads a constant in its own value, which throws', 'export const self = [self];'],
    // `extends` reads `config.prototype`, which a proxy answers with a getter.
    ['extends an imported value, whose prototype it reads', 'export class Tool extends config {}'],
    ['extends a class declared below, which throws', 'export class Tool extends Base {}\nclass Base {}'],
    ['decorates a class, which runs the decorator', 'function mark(value: unknown) { return value; }\n@mark export class Tool {}'],
    ['decorates a member, which runs the decorator', 'function mark(value: unknown) { return value; }\nexport class Tool { @mark size = 0; }'],
    // Its `Symbol.dispose` runs as the module finishes loading.
    ['declares with `using`, which disposes of the value', 'using local = config;'],
    ['declares with `await using`, which disposes of the value', 'await using local = config;'],
  ])('%s', (_name, source) => {
    expect(quiet(source)).toBe(false);
  });

  it('is imported where a cycle reading an import as it loads was reached: the cycle runs as it did, and throws', () => {
    // Loading `./a` runs `./b` first, which reads `fromA` before `./a` declared it.
    const cycle = {
      './a.tsx': "import { b } from './b';\nexport const fromA = 1;\nexport function read() { return b; }",
      './b.tsx': "import { fromA } from './a';\nexport const b = [fromA];",
      './t.tsx': "import { read } from './a';",
    };
    expect(droppable(cycle, './t.tsx')).toEqual({});
    // Off a cycle, the import ran first and holds its value.
    expect(droppable({ ...cycle, './a.tsx': 'export const fromA = 1;\nexport function read() { return 1; }' }, './t.tsx')).toEqual({ './a': [] });
  });
});

// Fixtures name modules above their own folder in double quotes: `structure.test.ts` reads every
// single-quoted `from '…'` in this folder as an import of this file.
describe('what a copy imports in place of a module it leaves out', () => {
  it('is each module beneath it that does something, in the order they ran, and not the modules that only declare', () => {
    // `./Editor` only declares; `./format` makes a formatter. The page still makes it, without the editor.
    expect(droppable({
      './src/Pages.tsx': "import { Editor } from './desk/Editor';\nexport const read = () => Editor;",
      './src/desk/Editor.tsx': 'import { format } from "../format";\nimport { Field } from "./Field";\nexport function Editor() { return [format, Field]; }',
      './src/desk/Field.tsx': 'import { start } from "../init";\nexport function Field() { return start; }',
      './src/format.tsx': "export const format = new Intl.NumberFormat('en-GB');",
      './src/init.tsx': "console.log('init');\nexport function start() {}",
    }, './src/Pages.tsx')).toEqual({ './desk/Editor': ['./format', './init'] });
  });

  it('is each resolved stylesheet it loads, in order, by its path', () => {
    expect(droppable({
      './src/pages/Pages.tsx': 'import { Form } from "../parts/Form";\nexport const read = () => Form;',
      './src/parts/Form.tsx': "import './form.css';\nimport { Field } from './Field';\nexport function Form() { return Field; }",
      './src/parts/Field.tsx': "import styles from './field.module.css';\nexport function Field() { return styles; }",
    }, './src/pages/Pages.tsx', {
      resolveStylesheet(specifier, importer) {
        if (specifier === './form.css' && importer === './src/parts/Form.tsx') {
          return './src/styles/theme.css';
        }
        if (specifier === './field.module.css' && importer === './src/parts/Field.tsx') {
          return './src/parts/field.module.css';
        }
      },
    })).toEqual({
      '../parts/Form': ['../styles/theme.css', '../parts/field.module.css'],
    });
  });

  it('is never a module the compiler did not resolve: the copy imports the module naming it, which finds it from where it did', () => {
    // A Vite plugin may resolve a relative import by the importing file's name.
    const modules = {
      './src/pages/Pages.tsx': 'import { Form } from "../parts/Form";\nexport const read = () => Form;',
      './src/parts/Form.tsx': "import './review-relative';\nexport function Form() {}",
    };
    expect(droppable(modules, './src/pages/Pages.tsx')).toEqual({});
    expect(droppable({ ...modules, './src/parts/Form.tsx': "import './form.css';\nexport function Form() {}" }, './src/pages/Pages.tsx')).toEqual({});
    expect(droppable({ ...modules, './src/parts/Form.tsx': "import labels from './labels.json' with { type: 'json' };\nexport function Form() { return labels; }" }, './src/pages/Pages.tsx')).toEqual({});
    expect(droppable({ ...modules, './src/parts/Form.tsx': "import raw from './form.css?raw';\nexport function Form() { return raw; }" }, './src/pages/Pages.tsx')).toEqual({});
  });

  it('names a module outside the program root from the copy, as far up as it lies', () => {
    // A workspace's sibling package: `../business/src/setup` from the root is two folders up from `src/routes`.
    expect(droppable({
      './src/routes/Pages.tsx': 'import { Theme } from "../../../business/src/Theme";\nexport const read = () => Theme;',
      '../business/src/Theme.tsx': "import './setup';\nexport function Theme() {}",
      '../business/src/setup.tsx': "console.log('setup');",
    }, './src/routes/Pages.tsx')).toEqual({ '../../../business/src/Theme': ['../../../business/src/setup'] });
  });

  it('is never a package: the bundler finds one by the file naming it, so the copy imports that module', () => {
    const modules = {
      './src/Pages.tsx': "import { Editor } from './desk/Editor';\nimport { Board } from './Board';\nexport const read = () => [Editor, Board];",
      './src/desk/Editor.tsx': "import { Field } from './Field';\nexport function Editor() { return Field; }",
      './src/desk/Field.tsx': "import { chart } from 'chart';\nexport function Field() { return chart; }",
      './src/Board.tsx': "import { chart } from 'chart';\nexport function Board() { return chart; }",
    };
    // A resolver may answer by the importer's name, even in the same folder: `./Board` stays.
    expect(droppable(modules, './src/Pages.tsx')).toEqual({ './desk/Editor': ['./desk/Field'] });
  });

  it("keeps each import's attributes", () => {
    expect(droppable({
      './src/Pages.tsx': "import { Board } from './Board';\nexport const read = () => Board;",
      './src/Board.tsx': "import './setup' with { mode: 'eager' };\nexport function Board() {}",
      './src/setup.tsx': "console.log('setup');",
    }, './src/Pages.tsx')).toEqual({ './Board': ['./setup with mode: eager'] });
  });

  it('is the module itself when it imports a name it reads nothing of as a value: the build erases or keeps that import by its settings', () => {
    const modules = {
      './t.tsx': "import { run } from './m';",
      './m.tsx': "import { start } from './init';\nimport { Shape } from './init';\nexport function run(): Shape { return 1; }",
      './init.tsx': "console.log('init');\nexport function start() {}\nexport type Shape = number;",
    };
    // Unsplit, TypeScript erases both imports of `./init`, unless `verbatimModuleSyntax` keeps them.
    expect(droppable(modules, './t.tsx')).toEqual({});
    // Read as a value, the import runs whatever the settings.
    expect(droppable({ ...modules, './m.tsx': "import { start } from './init';\nexport function run() { return start; }" }, './t.tsx')).toEqual({ './m': ['./init'] });
    // Run or erased, an import of a module that only declares does nothing either way.
    expect(droppable({ ...modules, './init.tsx': 'export function start() {}\nexport type Shape = number;' }, './t.tsx')).toEqual({ './m': [] });
  });

  it("is nothing for the framework's entries that only declare, and the module itself for one that does something", () => {
    const modules = {
      './t.tsx': "import { run } from './m';",
      './m.tsx': "import { mount } from '@auwla/runtime';\nimport { link } from '@auwla/router';\nexport function run() { return [mount, link]; }",
    };
    expect(droppable(modules, './t.tsx')).toEqual({ './m': [] });
    // `@auwla/runtime/hydrate` installs the hydration runtime as it loads.
    expect(droppable({ ...modules, './m.tsx': "import '@auwla/runtime/hydrate';\nexport function run() {}" }, './t.tsx')).toEqual({});
    // A package declaring no `sideEffects` may do anything as it loads.
    expect(droppable({ ...modules, './m.tsx': "import { compile } from '@auwla/compiler';\nexport function run() { return compile; }" }, './t.tsx')).toEqual({});
  });

  it('is nothing for a module it defers, which runs only when read', () => {
    expect(droppable({
      './t.tsx': "import { run } from './m';",
      './m.tsx': "import defer * as tools from './tools';\nexport function run() { return tools; }",
      './tools.tsx': "console.log('tools');",
    }, './t.tsx')).toEqual({});
  });

  it('is nothing for the framework, types, or a pure barrel, which a build skips by its contract', () => {
    const modules = {
      './m.tsx': "import { part } from './barrel';\nimport { mount } from '@auwla/runtime';\nimport type { Shape } from 'some-package';\nexport const run = () => [mount, part];",
      './barrel.tsx': "export * from './parts';\nconsole.log('barrel');",
      './parts.tsx': 'export const part = 1;',
      './t.tsx': "import { run } from './m';\nexport { part } from './barrel';",
    };
    // Not a pure barrel, `./barrel` logs as it loads: it runs in `./m`'s place.
    expect(droppable(modules, './t.tsx')).toEqual({ './m': ['./barrel'] });
    expect(droppable(modules, './t.tsx', { pureBarrels: ['./barrel.tsx'] })).toEqual({ './m': [], './barrel': [] });
  });
});

describe("the framework's entries that only declare", () => {
  it('are those its packages declare free of side effects, as the bundler reads `sideEffects`', () => {
    const packages = join(import.meta.dir, '../../../..');
    const differ: string[] = [];
    for (const folder of readdirSync(packages)) {
      const file = join(packages, folder, 'package.json');
      if (!existsSync(file)) continue;
      const manifest = JSON.parse(readFileSync(file, 'utf8')) as { name: string; exports?: Record<string, unknown>; sideEffects?: boolean | string[] };
      if (!manifest.name.startsWith('@auwla/')) continue;
      for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
        const specifier = manifest.name + subpath.slice(1);
        const loaded = browserFile(target);
        const effects = manifest.sideEffects === undefined || manifest.sideEffects === true
          || (Array.isArray(manifest.sideEffects) && loaded !== undefined && manifest.sideEffects.includes(loaded));
        if (frameworkQuiet(specifier) === effects) differ.push(`${specifier}: ${effects ? 'does something' : 'only declares'}`);
      }
    }
    expect(differ).toEqual([]);
  });
});

/** The file an export condition map gives a browser's `import`. */
function browserFile(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (target === null || typeof target !== 'object') return undefined;
  const conditions = target as Record<string, unknown>;
  return browserFile(conditions.browser ?? conditions.import ?? conditions.default);
}

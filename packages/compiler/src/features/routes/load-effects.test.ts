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

/** A module's load twin, as `planRouteModules` names it: `./m.tsx` → `./m.aw-0load.tsx`. */
const twinPath = (path: string) => path.replace(/(\.[^./]+)$/, '.aw-0load$1');

/**
 * `target`'s droppable imports, by specifier, each with what a copy imports in its place, marked
 * ` with …` when that import has attributes.
 */
function droppable(modules: Record<string, string>, target: string, options: CompileModulesOptions = {}): Record<string, readonly string[]> {
  return droppableAndTwins(modules, target, options).droppable;
}

/** `droppable`, with the names of each load twin the copy imports, by path. */
function droppableAndTwins(modules: Record<string, string>, target: string, options: CompileModulesOptions = {}) {
  const resolved = resolve(Object.entries(modules).map(([path, source]) => parseModule(path, source)), options).modules;
  const effects = loadEffects(resolved, options, twinPath);
  const found = effects.droppableImports(resolved.find((entry) => entry.path === target)!.module);
  const droppable: Record<string, readonly string[]> = Object.fromEntries([...found].map(([specifier, instead]) => [specifier, instead.map((entry) => entry.attributes.length === 0
    ? entry.specifier
    : `${entry.specifier} with ${entry.attributes.map((attribute) => `${(attribute.key as { name?: string }).name}: ${attribute.value.value}`).join(', ')}`)]));
  const twins = Object.fromEntries([...effects.twins()].map(([path, twin]) => [path, twin.names]));
  return { droppable, twins };
}

/** What each load twin a copy of `target` imports imports first (`LoadTwin.after`), by path. */
function twinsAfter(modules: Record<string, string>, target: string, options: CompileModulesOptions = {}) {
  const resolved = resolve(Object.entries(modules).map(([path, source]) => parseModule(path, source)), options).modules;
  const effects = loadEffects(resolved, options, twinPath);
  effects.droppableImports(resolved.find((entry) => entry.path === target)!.module);
  return Object.fromEntries([...effects.twins()].map(([path, twin]) => [path, twin.after?.map((entry) => entry.specifier) ?? null]));
}

/** Whether a copy may pass through `./m.tsx`, holding `source` and importing `config` from `./config.tsx`. */
function quiet(source: string): boolean {
  const instead = droppable({
    './config.tsx': 'export const config = { flag: 1, list: [] };',
    './m.tsx': `import { config } from './config';\n${source}`,
    './t.tsx': "import './m';",
  }, './t.tsx')['./m'];
  // A copy importing its load twin in its place still runs what it does.
  return instead !== undefined && !instead.includes('./m.aw-0load.tsx');
}

describe('a module that only declares', () => {
  it.each([
    ['declares functions, types and literal constants', "export function f() { return config.flag; }\nexport type T = string;\nexport const TITLE = 'Desk';"],
    ['computes with literals', "export const limit = 2 * 3 + 1;\nexport const label = `${2 * 3} items`;\nexport const none = undefined ?? NaN;"],
    ['holds a regular expression, which making runs no code of the program', 'export const pattern = /x/g;'],
    ['keys an object or a class member by a literal', "export const flags = { ['a' + 1]: 1 };\nexport class Flags { [2]() {} static ['b'] = 1; }"],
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
    // A regular expression is an object: converting it runs `RegExp.prototype`'s, which a program
    // may replace (review 2026-12-03).
    ['turns a regular expression into text', 'export const pattern = `${/x/}`;'],
    ['adds to a regular expression', "export const pattern = /x/ + '';"],
    ['keys an object by a regular expression', "export const flags = { [/hello/]: 'yes' };"],
    ['keys a class member by a regular expression', 'export class Flags { [/hello/]() {} }'],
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
    // `./Editor` only declares; `./format` makes a formatter, which its load twin holds. The page
    // still makes it, without the editor; `./init` runs a statement, which no twin can hold.
    expect(droppable({
      './src/Pages.tsx': "import { Editor } from './desk/Editor';\nexport const read = () => Editor;",
      './src/desk/Editor.tsx': 'import { format } from "../format";\nimport { Field } from "./Field";\nexport function Editor() { return [format, Field]; }',
      './src/desk/Field.tsx': 'import { start } from "../init";\nexport function Field() { return start; }',
      './src/format.tsx': "export const format = new Intl.NumberFormat('en-GB');",
      './src/init.tsx': "console.log('init');\nexport function start() {}",
    }, './src/Pages.tsx')).toEqual({ './desk/Editor': ['./format.aw-0load.tsx', './init'] });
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

  it("is never a module loading the framework's stylesheet, which styles the page", () => {
    // Left out as a framework entry that only declares, a split page lost its transitions' looks.
    expect(droppable({
      './src/Pages.tsx': "import { Shell } from './Shell';\nexport const read = () => Shell;",
      './src/Shell.tsx': "import '@auwla/runtime/transitions.css';\nexport function Shell() {}",
    }, './src/Pages.tsx')).toEqual({});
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

describe("a module's load twin", () => {
  /** What a copy of `./t.tsx` imports for `./m.tsx`, holding `source`, and the names each twin takes. */
  const split = (source: string, modules: Record<string, string> = {}, options: CompileModulesOptions = {}) => droppableAndTwins({
    './t.tsx': "import { run } from './m';",
    './m.tsx': source,
    './config.tsx': "export const config = { locale: 'en-GB' };",
    ...modules,
  }, './t.tsx', options);

  it("holds what the module makes as it loads, which a copy imports in the module's place", () => {
    expect(split("const date = new Intl.DateTimeFormat('en-GB');\nexport function run() { return date.format(0); }")).toEqual({
      droppable: { './m': ['./m.aw-0load.tsx'] },
      twins: { './m.aw-0load.tsx': ['date'] },
    });
  });

  it('takes every declaration of the module what it makes reads', () => {
    const source = "const LOCALE = 'en-GB';\nfunction make() { return new Intl.DateTimeFormat(LOCALE); }\nexport const date = make();\nexport function run() { return date; }";
    expect(split(source).twins).toEqual({ './m.aw-0load.tsx': ['LOCALE', 'make', 'date'] });
    // A function waiting inside waits for itself, not for the module.
    expect(split("async function load() { return await fetch('/rates'); }\nconst rates = load();\nexport function run() { return rates; }").twins)
      .toEqual({ './m.aw-0load.tsx': ['load', 'rates'] });
  });

  it("comes after what the module's imports did, where the module ran it", () => {
    expect(split("import './init';\nimport { label } from './label';\nconst date = new Intl.DateTimeFormat();\nexport function run() { return [label, date]; }", {
      './init.tsx': "console.log('init');",
      './label.tsx': "import './label.css';\nexport const label = 'Date';",
    }, { resolveStylesheet: (specifier) => specifier === './label.css' ? './label.css' : undefined }).droppable)
      .toEqual({ './m': ['./init', './label.css', './m.aw-0load.tsx'] });
  });

  it("imports first what the module's imports did, so it waits for one waiting at its top level, as the module did", () => {
    // Beside `./setup` in the copy, the twin ran while `./setup` waited (review 2026-12-03).
    const modules = {
      './t.tsx': "import { run } from './ui/m';",
      './setup.tsx': "console.log('setup started');\nawait 0;\nconsole.log('setup finished');",
      './ui/m.tsx': "import '../setup';\nimport { label } from './label';\nimport { Price } from './price';\n"
        + "const date = new Intl.DateTimeFormat();\nexport function run() { return [label, date, Price]; }",
      './ui/label.tsx': "import './label.css';\nexport const label = 'Date';",
      './ui/price.tsx': 'const money = new Intl.NumberFormat();\nexport function Price() { return money; }',
    };
    const options = { resolveStylesheet: (specifier: string) => specifier === './label.css' ? './ui/label.css' : undefined };
    expect(droppable(modules, './t.tsx', options)).toEqual({ './ui/m': ['./setup', './ui/label.css', './ui/price.aw-0load.tsx', './ui/m.aw-0load.tsx'] });
    // Not its stylesheets, which wait for nothing; a twin beneath it, which waits for its own.
    expect(twinsAfter(modules, './t.tsx', options)).toEqual({
      './ui/price.aw-0load.tsx': [],
      './ui/m.aw-0load.tsx': ['../setup', './price.aw-0load.tsx'],
    });
  });

  it.each([
    ['runs a statement', "console.log('m');\nexport function run() {}"],
    ['reads an import as it loads, which the twin would load', "import { config } from './config';\nexport const date = new Intl.DateTimeFormat(config.locale);\nexport function run() {}"],
    ['calls a function reading an import', "import { config } from './config';\nfunction make() { return new Intl.DateTimeFormat(config.locale); }\nexport const date = make();\nexport function run() {}"],
    ['declares with `var`, which a statement above reads as `undefined`', 'var date = new Intl.DateTimeFormat();\nexport function run() { return date; }'],
    ['assigns the value elsewhere, which an import of it could not', "let date = new Intl.DateTimeFormat();\nexport function run() { date = new Intl.DateTimeFormat('fr'); }"],
    ['renders', 'const icon = <i>icon</i>;\nexport function run() { return icon; }'],
    ['reads its own path', "const icon = new URL('./icon.png', import.meta.url);\nexport function run() { return icon; }"],
    ['imports from its own path', "const later = import('./config');\nexport function run() { return later; }"],
    ['waits at the top level', 'const rates = await fetch("/rates");\nexport function run() { return rates; }'],
    ['names `eval`, whose code may read any name', "const date = new Intl.DateTimeFormat();\nexport function run() { return eval('date'); }"],
    ['disposes of a value as it finishes loading', 'using handle = { [Symbol.dispose]() {} };\nexport function run() {}'],
  ])('is none when the module %s', (_, source) => {
    expect(split(source)).toEqual({ droppable: {}, twins: {} });
  });

  it('is none on an import cycle, which runs the module that a program imports first last', () => {
    expect(split("import { other } from './other';\nconst date = new Intl.DateTimeFormat();\nexport function run() { return [date, other]; }", {
      './other.tsx': "import { run } from './m';\nexport function other() { return run; }",
    })).toEqual({ droppable: {}, twins: {} });
    expect(split("import { run as again } from './m';\nconst date = new Intl.DateTimeFormat();\nexport function run() { return [date, again]; }"))
      .toEqual({ droppable: {}, twins: {} });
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

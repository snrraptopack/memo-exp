/**
 * Load twins (`load-twin.ts`): a compiled module printed in two, and when compiling changed what
 * allowed it. Which modules get one is in `load-effects.test.ts`; what a copy imports, in
 * `route-modules.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { parse, print, type Node } from 'yuku';
import type { LoadedInstead } from './load-effects';
import { loadTwinTrees } from './load-twin';

type Program = Extract<Node, { type: 'Program' }>;

/** `source`, compiled, split for `names`, the twin importing `after` first: the module and its twin as printed, or null. */
function split(source: string, names: readonly string[], after: readonly LoadedInstead[] = []): { module: string; twin: string } | null {
  const tree = parse(source, { lang: 'ts', sourceType: 'module' } as never).program as Program;
  const trees = loadTwinTrees(tree, names, './m.aw-0load.tsx', after);
  return trees === null ? null : { module: print(trees.module).code.trim(), twin: print(trees.twin).code.trim() };
}

describe('a module printed in two', () => {
  it('moves the declarations to its twin, and imports them back after every other import', () => {
    expect(split("import { part } from './part';\nconst date = new Intl.DateTimeFormat();\nexport function show() { return [part, date.format(0)]; }", ['date'])).toEqual({
      module: "import { part } from './part';\nexport function show() {\n  return [part, date.format(0)];\n}\nimport \"./m.aw-0load.tsx\";\nimport { date } from \"./m.aw-0load.tsx\";",
      twin: 'const date = new Intl.DateTimeFormat();\nexport { date };',
    });
  });

  it('exports from the module what it exported, and imports without names what it reads nothing of', () => {
    expect(split("export const date = new Intl.DateTimeFormat();\nconst unread = new Intl.NumberFormat();\nexport function show() { return 1; }", ['date', 'unread'])).toEqual({
      module: "export function show() {\n  return 1;\n}\nexport { date };\nimport \"./m.aw-0load.tsx\";\nimport { date } from \"./m.aw-0load.tsx\";",
      twin: 'const date = new Intl.DateTimeFormat();\nconst unread = new Intl.NumberFormat();\nexport { date };',
    });
  });

  it("imports first what the module's imports did, with their attributes, so it runs once they have finished", () => {
    const tree = parse("const data = 1 as const;\nimport config from './config.json' with { type: 'json' };", { lang: 'ts', sourceType: 'module' } as never).program as Program;
    const attributes = (tree.body[1] as Extract<Node, { type: 'ImportDeclaration' }>).attributes;
    const after = [{ specifier: './setup', attributes: [] }, { specifier: './config.json', attributes }, { specifier: './label.aw-0load.tsx', attributes: [] }];
    expect(split("import { part } from './part';\nconst date = new Intl.DateTimeFormat();\nexport function show() { return [part, date]; }", ['date'], after)?.twin).toBe(
      "import \"./setup\";\nimport \"./config.json\" with { type: 'json' };\nimport \"./label.aw-0load.tsx\";\nconst date = new Intl.DateTimeFormat();\nexport { date };",
    );
  });

  it("imports in the twin what it reads of the framework's imports that only declare, which compiling added", () => {
    const source = "import * as _data from '@auwla/data/internal';\nimport { part } from './part';\n"
      + 'const date = _data.whenSourceInputs(() => [], () => new Intl.DateTimeFormat());\nexport function show() { return [part, date, _data]; }';
    expect(split(source, ['date'])?.twin).toBe("import * as _data from '@auwla/data/internal';\nconst date = _data.whenSourceInputs(() => [], () => new Intl.DateTimeFormat());\nexport { date };");
  });

  it("doesn't count a property's name as a read of the module's name", () => {
    const source = "function month() { return 1; }\nconst date = new Intl.DateTimeFormat('en', { month: 'long' }).formatToParts;\nexport function show() { return [month(), date]; }";
    expect(split(source, ['date'])?.twin).toBe("const date = new Intl.DateTimeFormat('en', { month: 'long' }).formatToParts;\nexport { date };");
  });

  it('moves a declaration before a frame, or beside one opened inside a function', () => {
    const source = 'const date = new Intl.DateTimeFormat();\nfunction refresh() { const frame = scope.enter(); scope.leave(frame); }\n'
      + 'const _sharedFrame = scope.enter();\nexport function show() { return [date, refresh]; }';
    expect(split(source, ['date'])?.twin).toBe('const date = new Intl.DateTimeFormat();\nexport { date };');
  });
});

describe('a module left whole, its twin loading it', () => {
  it.each([
    ['a declaration reads a name the twin holds not', "import { read } from './r';\nconst date = read(new Intl.DateTimeFormat());\nexport function show() { return date; }", ['date']],
    ['the module assigns a name the twin holds', "let date = new Intl.DateTimeFormat();\nexport function show() { date = null; }", ['date']],
    ['a declaration declares a name the twin holds not', 'const date = new Intl.DateTimeFormat(), other = 1;\nexport function show() { return [date, other]; }', ['date']],
    ['a declaration declares a name the twin holds not, in place of one it should', 'const date = new Intl.DateTimeFormat(), other = 1;\nexport function show() { return [date, other]; }', ['date', 'gone']],
    ['no declaration declares a name the twin should hold', 'const date = new Intl.DateTimeFormat();\nexport function show() { return date; }', ['date', 'gone']],
    ['compiling turned a declaration into a statement', 'export default new Intl.DateTimeFormat();', ['default']],
    ['a declaration reads an import of the framework that does something', "import { start } from '@auwla/runtime/hydrate';\nconst date = start(new Intl.DateTimeFormat());\nexport function show() { return date; }", ['date']],
    ['a declaration runs inside the frame the compiler opened for the module',
      'const _sharedFrame = _sharedScope.enter();\nconst date = new Intl.DateTimeFormat();\n_completeShared(void 0);\nexport function show() { return date; }', ['date']],
    ['a declaration runs inside a computation', 'const _computation = createComputation();\n_computation.begin(true);\nconst date = new Intl.DateTimeFormat();\nexport function show() { return date; }', ['date']],
  ])('when %s', (_, source, names) => {
    expect(split(source, names)).toBeNull();
  });
});

/** The characters that a `\p{…}` stands for, once in an app (`src/build/unicode-classes.ts`, `src/build/patterns.ts`). */
import { expect, it } from 'bun:test';
import { withPatternsKept } from '../src/build/patterns.ts';
import { charactersOf, piecesOf } from '../src/build/unicode-classes.ts';

/** `code` with each class by its name, as `moduleOf` calls it. */
const shared = (code: string) => withPatternsKept(code, 'module.ts', (property) => property.replace(/[\\{}]/g, ''));

/** What `code` gives, which ends in `return`, with the classes in place of their modules. */
function run(code: string): unknown {
  const imported = [...code.matchAll(/^import (\w+) from "([pP])(\w+)";$/gm)].map(([, name, kind, property]) => `const ${name} = ${JSON.stringify(charactersOf(`\\${kind}{${property}}`))};`);
  return new Function(`${imported.join('')}${code.replace(/^(?:import|export) .*$/gm, '')}`)();
}

it('knows every character of a class, and none beside', () => {
  for (const property of ['\\p{L}', '\\P{L}', '\\p{P}', '\\p{Cs}', '\\p{Any}', '\\p{Extended_Pictographic}', '\\p{Script=Greek}']) {
    const [ours, own] = [new RegExp(`^[${charactersOf(property)}]$`, 'u'), new RegExp(`^${property}$`, 'u')];
    const wrong: string[] = [];
    for (let code = 0; code <= 0x10ffff; code += 1) {
      const character = String.fromCodePoint(code);
      if (ours.test(character) !== own.test(character)) {
        wrong.push(code.toString(16));
      }
    }
    expect([property, wrong]).toEqual([property, []]);
  }
  expect(charactersOf('\\p{Nothing}')).toBeUndefined();
}, 30_000);

it('has each class once in a module, with a name for it', () => {
  expect(shared('export const word = /[\\p{L}\\p{N}_]+|\\p{L}$/u;')).toBe(
    'export const word = (/* @__PURE__ */ new RegExp("[" + __auwlaClass0 + __auwlaClass1 + "_]+|[" + __auwlaClass0 + "]$", "u"));\n'
    + 'import __auwlaClass0 from "pL";\nimport __auwlaClass1 from "pN";\n',
  );
  // A module of the older kind can import nothing.
  expect(shared('module.exports = /\\P{L}/gu;')).toBe('module.exports = (/* @__PURE__ */ new RegExp("[" + require("PL").default + "]", "gu"));\n');
});

it('finds what the pattern finds as it is written', () => {
  for (const code of [
    'return "Ama\u0301 ate 3 \\\\ p{L}".match(/[^\\p{L}\\p{M}\\\\]+/gu);',
    'return ["a-b", "é-", "-"].map((text) => /^[\\p{L}-]+\\p{Pd}?$/u.test(text));',
    'return "a]b[c".split(/[\\p{Ps}\\]]/u);',
    'const inner = (text) => /(?<=\\p{Lu})\\P{Lu}+/u.exec(text)?.[0]; return [inner("aBcd"), inner("ab"), inner("𐐀x")];',
  ]) {
    expect([code, run(shared(`export {};\n${code}`))]).toEqual([code, run(code)]);
  }
});

it('leaves a pattern as it is that means more than its characters', () => {
  expect(piecesOf('\\p{Lu}', 'iu')).toBeUndefined();
  expect(piecesOf('(?<first>\\p{L})', 'u')).toBeUndefined();
  expect(piecesOf('\\p{L}', '')).toBeUndefined();
  expect(piecesOf('\\p{Nothing}', 'u')).toBeUndefined();
  expect(shared('export const some = /\\p{L}/iu;')).toBe('export const some = /\\p{L}/iu;');
});

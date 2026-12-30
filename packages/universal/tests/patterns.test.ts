/** Patterns that a native page's engine cannot read, or reads slowly (`src/build/patterns.ts`). */
import { expect, it } from 'bun:test';
import { withDashesSpelledOut, withPatternsKept } from '../src/build/patterns.ts';

/** Run `code`, which exports nothing and ends in `return`, as a function's body. */
function run(code: string): unknown {
  return new Function(code)();
}

/** `code` is left as it is. */
function isKept(code: string): void {
  expect(withPatternsKept(code)).toBe(code);
}

it('writes an escaped dash as its number in a pattern with `u`, and nowhere else', () => {
  const dash = '\\-';
  expect(withDashesSpelledOut(`const slug = /^[\\w${dash}]+[${dash}.]$/u, name = /[a${dash}b]/v;`))
    .toBe('const slug = /^[\\w\\x2d]+[\\x2d.]$/u, name = /[a\\x2db]/v;');
  expect(run(withDashesSpelledOut(`return ["a-b", "a b", "-"].map((text) => /^[a-z${dash}]+$/u.test(text));`))).toEqual([true, false, true]);

  for (const code of [
    `const slug = /[\\w${dash}]/g; const url = "/u";`,
    // A backslash, and then a range from it.
    'const some = /[\\\\-a]/u;',
    `const text = "${dash} /u"; // /[${dash}]/u`,
  ]) {
    expect(withDashesSpelledOut(code)).toBe(code);
  }
});

it('makes a pattern once that is tried where it stands, or given to a text', () => {
  expect(withPatternsKept('const isWord = (text) => /\\p{L}$/u.test(text);'))
    .toBe('const isWord = (text) => (__auwlaPattern0 || (__auwlaPattern0 = /\\p{L}$/u)).test(text);\nvar __auwlaPattern0;\n');
  expect(withPatternsKept('function slug(name) { return name.replace(/[^\\p{L}]+/gu, "-"); }'))
    .toBe('function slug(name) { return name.replace(((__auwlaPattern0 || (__auwlaPattern0 = /[^\\p{L}]+/gu)).lastIndex = 0, __auwlaPattern0), "-"); }\nvar __auwlaPattern0;\n');
});

it('gives what the code gives as it is written, however often it runs', () => {
  const codes = [
    // One with `g` goes on from where it was, had it not been a new one each time.
    'const has = (text) => /\\p{Lu}/gu.test(text); return ["aB", "aB", "Bc", "b"].map(has);',
    'const first = (text) => /\\p{N}+/gu.exec(text)?.[0]; return ["a12", "a12b3", "7"].map(first);',
    'const words = (text) => [...text.matchAll(/\\p{L}+/gu)].map(([word]) => word); return [words("é ü"), words("é ü")];',
    // The same pattern again, from within its own use.
    'const wrap = (text, deep) => text.replace(/\\p{L}/gu, (one) => (deep ? wrap("xy", false) : one + one)); return [wrap("ab", true), wrap("ab", false)];',
    'const parts = (text) => text.split(/[\\p{Z}]/u); return [parts("a b"), parts("c d e")];',
  ];
  for (const code of codes) {
    const kept = withPatternsKept(`function run() { ${code} }\n`);
    expect(kept).toContain('__auwlaPattern0');
    expect([code, run(`${kept} return run();`)]).toEqual([code, run(code)]);
  }
});

it('leaves one that something may hold on to, that is made once, or that costs nothing', () => {
  isKept('const letters = /\\p{L}/u; const all = "é".match(/\\p{L}/u);');
  isKept('function pattern() { return /\\p{L}/u; }');
  isKept('const rule = () => ({ pattern: /\\p{L}/u });');
  isKept('const add = () => rules.push(/\\p{L}/u);');
  isKept('const source = () => /\\p{L}/u.source;');
  isKept('const next = (text) => /\\p{L}/uy.exec(text);');
  isKept('const isWord = (text) => /[a-z]$/.test(text); // \\p{L}');
  isKept('const text = () => "\\\\p{L}".replace("p{L}", "");');
});

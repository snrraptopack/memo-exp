/** The functions modules export, as plain values (`src/build/plain-exports.ts`). */
import { expect, it } from 'bun:test';
import { withPlainExports } from '../src/build/plain-exports.ts';

/** A script as Rspack writes it: a module that exports `exports`, each by a name of one letter, and has `body`. */
function script(exports: Record<string, string>, body: string): string {
  const getters = Object.entries(exports).map(([key, name]) => `  ${key}: () => (${name})`).join(',\n');
  return `(() => {
var __webpack_modules__ = ({
1(__unused_rspack_module, __webpack_exports__, __webpack_require__) {
__webpack_require__.d(__webpack_exports__, {
${getters}
});
${body}
},
});
function __webpack_require__(id) { const exports = {}; __webpack_modules__[id]({}, exports, __webpack_require__); return exports; }
(() => {
__webpack_require__.d = (exports, getters, values) => {
	for (const key in getters) Object.defineProperty(exports, key, { enumerable: true, get: getters[key] });
	for (const key in values) Object.defineProperty(exports, key, { enumerable: true, value: values[key] });
};
})();
return __webpack_require__(1);
})()`;
}

/** What the module exports, and which of it has no getter. */
function run(code: string): { exports: Record<string, any>; plain: string[] } {
  const exports = new Function(`return ${code}`)() as Record<string, unknown>;
  return { exports, plain: Object.keys(exports).filter((key) => Object.getOwnPropertyDescriptor(exports, key)!.get === undefined) };
}

it('gives a function that nothing assigns to as itself, and keeps the getter of everything else', () => {
  const { exports, plain } = run(withPlainExports(script(
    { a: 'add', b: '/* binding */ count', c: 'Shape', d: 'later', e: '/* binding */ once' },
    `let count = 0;
function add() { count++; return once(); }
class Shape {}
const later = () => 'later';
async function once() {}`,
  )));
  expect(plain.sort()).toEqual(['a', 'e']);
  exports.a();
  exports.a();
  // A variable is read as it is now.
  expect(exports.b).toBe(2);
  expect(new exports.c()).toBeInstanceOf(exports.c);
  expect(exports.d()).toBe('later');
  expect(exports.e()).toBeInstanceOf(Promise);
});

it('keeps the getter of a function that becomes another, however that is written', () => {
  for (const change of ['answer = () => 2;', '[answer] = [() => 2];', '({ answer } = { answer: () => 2 });', 'for (answer of [() => 2]);']) {
    const { exports, plain } = run(withPlainExports(script({ a: 'answer', b: 'change' }, `function answer() { return 1; }\nfunction change() { ${change} }`)));
    expect(plain).toEqual(['b']);
    exports.b();
    expect(exports.a()).toBe(2);
  }
});

it('is not misled by another of the same name, or by one in a block', () => {
  const inner = run(withPlainExports(script({ a: 'answer' }, 'function answer() { return 1; }\nfunction other(answer) { answer = 3; return answer; }')));
  expect(inner.plain).toEqual(['a']);
  const twice = run(withPlainExports(script({ a: 'answer' }, 'var answer;\nfunction answer() { return 1; }\nanswer = () => 2;')));
  expect(twice.plain).toEqual([]);
  expect(twice.exports.a()).toBe(2);
  const block = run(withPlainExports(script({ a: 'answer' }, 'var answer = () => 1;\n{ function answer2() {} }')));
  expect(block.plain).toEqual([]);
});

it('leaves a script of a bundler that takes no values, and one it went through already', () => {
  const code = script({ a: 'answer' }, 'function answer() { return 1; }');
  const old = code.replace('getters, values', 'getters');
  expect(withPlainExports(old)).toBe(old);
  const done = withPlainExports(code);
  expect(done).not.toBe(code);
  expect(withPlainExports(done)).toBe(done);
});

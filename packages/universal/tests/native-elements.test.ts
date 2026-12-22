/** Which of Lynx's elements an app's finished code uses (`src/native-elements.ts`). */
import { expect, it } from 'bun:test';
import { usedNativeElements } from '../src/native-elements.ts';

const used = (code: string) => usedNativeElements(code).map(({ name }) => name);

it.each([
  ['a drawing', '[["svg",["class","icon"],["path",0]]]', ['svg']],
  ['a drawing inside a view', "['view',0,['svg',0]]", ['svg']],
  ['the word alone', 'const name="svg";list.includes("svg")', []],
])('finds what the app uses: %s', (_what, code, expected) => {
  expect(used(code)).toEqual(expected);
});

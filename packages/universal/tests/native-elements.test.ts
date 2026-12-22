/** Which of Lynx's elements an app's finished code uses (`src/native-elements.ts`). */
import { expect, it } from 'bun:test';
import { usedNativeElements } from '../src/native-elements.ts';

const used = (code: string) => usedNativeElements(code).map(({ name }) => name);

it.each([
  ['a drawing', '[["svg",["class","icon"],["path",0]]]', ['svg']],
  ['a drawing inside a view', "['view',0,['svg',0]]", ['svg']],
  ['pages', '["scrollview",["class","a","pages","true"],""]', ['viewpager']],
  ['a scroll view of the class `pages`', '["scrollview",["class","pages"]],["view",["class","x"]]', []],
  ['pull to refresh', 'let l=t.setListener(n,"refresh",void 0,h,w)', ['refresh']],
  ['a film and a web page', '["view",0,["video",["src","a"]],["webview",0]]', ['video', 'webview']],
  ['the words of the page code itself', '__CreateElement("refresh",i),__CreateElement("video",i),e==="refresh"', []],
  ['the word alone', 'const name="svg";list.includes("svg")', []],
])('finds what the app uses: %s', (_what, code, expected) => {
  expect(used(code)).toEqual(expected);
});

it('takes blurring from the style sheets', () => {
  expect(usedNativeElements('', true).map(({ name }) => name)).toEqual(['blur']);
});

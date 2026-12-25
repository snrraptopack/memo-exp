/** Which of Lynx's elements an app's finished code uses (`src/build/native-elements.ts`). */
import { expect, it } from 'bun:test';
import { usedNativeElements } from '../src/build/native-elements.ts';

const used = (code: string) => usedNativeElements(code).map(({ name }) => name);

it.each([
  ['a drawing', '[["svg",["class","icon"],["path",0]]]', ['svg']],
  ['a drawing inside a view', "['view',0,['svg',0]]", ['svg']],
  ['pull to refresh', 'let l=t.setListener(n,"refresh",void 0,h,w)', ['refresh']],
  ['the same, put in place by the bundler', 'return w.addEventListener("refresh",null===c?h:void 0)', ['refresh']],
  ['a film and a web page', '["view",0,["video",["src","a"]],["webview",0]]', ['video', 'webview']],
  ['a canvas, once the page has the file for it', '__CreateElement(isAndroid()?"auwla-canvas":"svg",i)', ['canvas']],
  ['the words of the page code itself', '__CreateElement("refresh",i),__CreateElement("video",i),e==="refresh"', []],
  ['the word alone', 'const name="svg";list.includes("svg")', []],
])('finds what the app uses: %s', (_what, code, expected) => {
  expect(used(code)).toEqual(expected);
});

it('takes blurring from the style sheets', () => {
  expect(usedNativeElements('', true).map(({ name }) => name)).toEqual(['blur']);
});

it('finds a drawing that the compiler makes by a call, as for one whose attributes come from elsewhere', async () => {
  const { compiledApp } = await import('../src/build/native-build.ts');
  const output = { './Icon.auwla': 'const v = _data.createSourceComponentValue("svg", { "width": size }); createSourceComponentValue(Child, {});' };
  const app = compiledApp({ client: { ok: true, output, css: {} } } as never, '/app');
  expect(used(app.madeByCall)).toEqual(['svg']);
});

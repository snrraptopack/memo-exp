/** Which of Lynx's elements an app's finished code uses (`src/build/native-elements.ts`). */
import { expect, it } from 'bun:test';
import { usedNativeElements } from '../src/build/native-elements.ts';
import { laysTiles } from '../src/css/css-effects.ts';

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

it('takes blurring and tiles from the styles', () => {
  expect(usedNativeElements('', { blurs: true, tiles: false }).map(({ name }) => name)).toEqual(['blur']);
  expect(usedNativeElements('', { blurs: false, tiles: true }).map(({ name }) => name)).toEqual(['tiles']);
});

it.each([
  ['a size in pixels', '.a{background-image:linear-gradient(red,blue);background-size:22px 22px}', true],
  ['a part of the box', '.a{background-size:3.125% 100%}', true],
  ['a size in the shorthand', '.a{background:url(dots.png) 0 0 / 22px}', true],
  ['a size in a variable', '.a{background-size:var(--dot)}', true],
  ['a picture that fills its box', '.a{background:url(a.png) center / cover}.b{background-size:100% auto}', false],
  ['one that is there once', '.a{background:url(a.png) no-repeat 0 0 / 12px}', false],
  ['a color that is partly see-through', '.a{background:rgb(0 0 0 / 5%)}', false],
])('finds whether a background is laid in tiles: %s', (_what, css, expected) => {
  expect(laysTiles(css)).toBe(expected);
});

it('finds a drawing that the compiler makes by a call, as for one whose attributes come from elsewhere', async () => {
  const { compiledApp } = await import('../src/build/native-build.ts');
  const output = { './Icon.auwla': 'const v = _data.createSourceComponentValue("svg", { "width": size }); createSourceComponentValue(Child, {});' };
  const app = compiledApp({ client: { ok: true, output, css: {} } } as never, '/app');
  expect(used(app.madeByCall)).toEqual(['svg']);
});

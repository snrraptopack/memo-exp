import { expect, it } from 'bun:test';
import { toLynxCss, type BackdropBlur } from '../../src/lynx-css.ts';

it('turns scope selectors into the classes the native tree sets', () => {
  const css = `
    .row:where([data-aw-s-ab-cd]) { padding: 4px; }
    .row.done:where([data-aw-s-ab-cd]) .title:where([data-aw-s-ab-cd]) { color: gray; }
  `;

  expect(toLynxCss(css)).toBe(
    '.row.aw-s-ab-cd{padding:4px}'
      + '.row.done.aw-s-ab-cd .title.aw-s-ab-cd{color:gray}',
  );
});

it('gives :disabled and the document elements their native counterparts', () => {
  const css = `
    .add:where([data-aw-s-ab-cd]):disabled { opacity: 0.5; }
    body { background-color: #eee; }
    html, :root { color: black; }
  `;

  expect(toLynxCss(css)).toBe(
    '.add.aw-s-ab-cd.aw-disabled{opacity:0.5}'
      + 'page{background-color:#eee}'
      + 'page,:root{color:black}',
  );
});

it('gives a disabled View\'s [aria-disabled="true"] the native disabled class', () => {
  const css = `
    .add:where([data-aw-s-ab-cd])[aria-disabled="true"] { opacity: 0.5; }
    .other[aria-disabled=true] { opacity: 0.4; }
    .kept[aria-disabled="false"] { opacity: 1; }
  `;

  expect(toLynxCss(css)).toBe(
    '.add.aw-s-ab-cd.aw-disabled{opacity:0.5}'
      + '.other.aw-disabled{opacity:0.4}'
      + '.kept[aria-disabled="false"]{opacity:1}',
  );
});

it("keeps a field's ::placeholder, after the class that stands for its scope", () => {
  expect(toLynxCss('.input:where([data-aw-s-ab-cd])::placeholder { color: #8fa59a; }'))
    .toBe('.input.aw-s-ab-cd::placeholder{color:#8fa59a}');
});

it('leaves other selectors as written', () => {
  const css = '.a:where(.b) { color: red; } .c:not(.d) > .e { margin: 0; }';
  expect(toLynxCss(css)).toBe('.a:where(.b){color:red}.c:not(.d)>.e{margin:0}');
});

it("reads the safe area's sizes from the page's variables", () => {
  expect(toLynxCss('.bar{padding-top:env(safe-area-inset-top)}'))
    .toBe('.bar{padding-top:var(--auwla-safe-area-inset-top,0px)}');
  // Inside a calculation, and with a fallback, which a browser never uses for a name it knows.
  expect(toLynxCss('.bar{height:calc(50px + env(safe-area-inset-bottom, 20px))}'))
    .toBe('.bar{height:calc(50px + var(--auwla-safe-area-inset-bottom,0px))}');
  // Any other name is left as it is.
  expect(toLynxCss('.bar{top:env(titlebar-area-height,3px)}')).toBe('.bar{top:env(titlebar-area-height,3px)}');
});

it('takes out what blurs a backdrop, and says whose and how far', () => {
  const blurs: BackdropBlur[] = [];
  const css = '.app .bar:where([data-aw-s-ab]), .cover { color: red; -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px) saturate(1.2); } .plain { color: blue; }';
  expect(toLynxCss(css, blurs)).toBe('.app .bar.aw-s-ab,.cover{color:red}.plain{color:blue}');
  expect(blurs).toEqual([{ classes: ['bar', 'aw-s-ab'], radius: '12px' }, { classes: ['cover'], radius: '12px' }]);
});

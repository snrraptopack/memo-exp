import { expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../../src/lynx-css.ts';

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
      // Any other gets a class that stands for it, which the native tree sets.
      + '.kept.aw-at-0{opacity:1}',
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
  const css = '.app .bar:where([data-aw-s-ab]), .cover { color: red; -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px) saturate(1.2); } .plain { color: blue; }';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe('.app .bar.aw-s-ab,.cover{color:red}.plain{color:blue}');
  expect(context.notes.blurs).toEqual([{ classes: ['bar', 'aw-s-ab'], radius: '12px' }, { classes: ['cover'], radius: '12px' }]);
});

it("gives HTML's tags a class each, and an app's own classes more weight than those", () => {
  const css = 'h1 { margin: 0; } .card h2:first-child { color: red; } * { box-sizing: border-box; } input:checked { opacity: 1; }';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe(
    '.aw-h1{margin:0}'
      + '.card.card.card .aw-h2.aw-first-child{color:red}'
      + '.aw-html,*{box-sizing:border-box}'
      + '.aw-input.aw-checked{opacity:1}',
  );
  expect(context.notes.places).toEqual(['first-child']);
});

it('notes what a style says of how an element is built', () => {
  const css = '.list { overflow-y: auto; } .row span { display: inline-flex; } .pill { padding: 2px; } .plain { color: red; } .over { position: absolute; }';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.hints).toEqual([
    { classes: ['list'], scroll: 'y' },
    { classes: ['aw-span'], display: 'inline-flex' },
    { classes: ['pill'], boxed: true },
    { classes: ['over'], apart: true },
  ]);
});

it('says a grid that only centers as a column, since Lynx makes a text as big as its cell', () => {
  expect(toLynxCss('.a { display: grid; place-items: center; }')).toBe('.a{display:flex;flex-direction:column;align-items:center;justify-content:center}');
  // One with columns is a grid.
  expect(toLynxCss('.a { display: grid; align-items: center; grid-template-columns: 1fr 1fr; }')).toBe('.a{display:grid;align-items:center;grid-template-columns:1fr 1fr}');
});

it('takes rules out of the rules they are written in', () => {
  expect(flatCss('.card { color: red; h2 { margin: 0; } }').replace(/\s+/g, ' ').trim()).toBe('.card { color: red; } .card h2 { margin: 0; }');
});

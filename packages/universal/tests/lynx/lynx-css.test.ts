import { expect, it } from 'bun:test';
import { toLynxCss } from '../../src/lynx-css.ts';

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

it('leaves other selectors as written', () => {
  const css = '.a:where(.b) { color: red; } .c:not(.d) > .e { margin: 0; }';
  expect(toLynxCss(css)).toBe('.a:where(.b){color:red}.c:not(.d)>.e{margin:0}');
});

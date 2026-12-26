/** The variables that the build sets beside the app's own (`src/css/css-companions.ts`), and those the page has to know. */
import { expect, it } from 'bun:test';
import { cssContext, toLynxCss } from '../src/css/lynx-css.ts';

/** `css` for Lynx in an app that brings a font. */
function withFont(css: string): string {
  return toLynxCss(css, cssContext([css], ['Syne']));
}

it('gives a weight that a variable holds to the axis of the font', () => {
  const css = withFont('[data-look="a"]{--heavy:700}.b{--heavy:500}.title{font-weight:var(--heavy)}');
  expect(css).toContain('--aw-wght-heavy:"wght" 700');
  expect(css).toContain('--aw-wght-heavy:"wght" 500');
  expect(css).toContain('.title{font-variation-settings:var(--aw-wght-heavy);font-weight:var(--heavy)}');
});

it('follows a weight through another variable, and has what stands in for one that nobody sets', () => {
  const css = withFont(':root{--bold:bold;--title:var(--bold);--size:700}.a{font-weight:var(--title, 500);width:var(--size)}');
  expect(css).toContain('--aw-wght-title:var(--aw-wght-bold)');
  expect(css).toContain('--aw-wght-bold:"wght" 700');
  expect(css).toContain('.a{font-variation-settings:var(--aw-wght-title, "wght" 500)');
  // One that is no weight anywhere is left alone.
  expect(css).not.toContain('--aw-wght-size');
});

it('says with each weight what else the font needs, which would be gone otherwise', () => {
  const css = '.a{font-weight:500}.b{font-weight:bold}.c{font-weight:var(--heavy, 600)}';
  const out = toLynxCss(css, cssContext([css], ['Bricolage Grotesque'], ', "opsz" 14'));
  expect(out).toContain('.a{font-variation-settings:"wght"500,"opsz"14;');
  expect(out).toContain('.b{font-variation-settings:"wght"700,"opsz"14;');
  expect(out).toContain('var(--aw-wght-heavy, "wght" 600, "opsz" 14)');
});

it('leaves weights alone in an app without a font of its own', () => {
  const css = ':root{--heavy:700}.a{font-weight:var(--heavy)}';
  expect(toLynxCss(css)).toBe(css);
});

it('has `currentColor` as the color that the nearest rule gives', () => {
  const css = toLynxCss('.badge{color:var(--good)}.dot{background:currentColor}.ring{box-shadow:inset 0 0 0 1px currentColor}');
  expect(css).toContain('.badge{--aw-color:var(--good);color:var(--good)}');
  expect(css).toContain('.dot{background-color:var(--aw-color, black);background-image:none}');
  expect(css).toMatch(/\.ring\{box-shadow:inset 0 0 0 1px var\(--aw-color, black\)\}/);
});

it('draws an edge and a shadow without a color in that color too', () => {
  const css = toLynxCss('.a{border:2px solid;box-shadow:0 0 4px, 0 0 1px red}.b{border:none}.c{border:1px solid var(--line)}.d{border:0}');
  expect(css).toContain('border:2px solid var(--aw-color, black)');
  expect(css).toMatch(/box-shadow:0 0 4px var\(--aw-color, black\), ?0 0 1px red/);
  expect(css).toContain('.b{border:none}');
  expect(css).toContain('.c{border:1px solid var(--line)}');
  expect(css).toContain('.d{border:0}');
});

it('sets no variable for the color where nothing draws in it', () => {
  const css = '.a{color:red}.b{fill:currentColor}.c{background-image:url("data:image/svg+xml,<svg fill=\'currentColor\'/>")}';
  expect(toLynxCss(css)).not.toContain('--aw-color');
});

it('does not set the variable to the color it already is', () => {
  const css = toLynxCss('.a{color:inherit}.b{color:currentColor;background-color:currentColor}');
  expect(css).not.toContain('--aw-color:');
});

it('tells the page which variables an element sets, if it needs them itself', () => {
  const css = ':root{--ink:#111}[data-look="a"]{--ink:#222;--gap:4px;--letters:uppercase}:root[data-look="a"]{--ink:#333}'
    + '.t{color:var(--ink);text-transform:var(--letters)}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.scopedVars).toEqual([{ classes: ['aw-at-0'], vars: { '--ink': '#222', '--letters': 'uppercase' }, after: 1 }]);
});

it('takes a rule for a part of a field for that part alone', () => {
  const css = '.find::-webkit-search-cancel-button{display:none}.find::placeholder{color:red}.find{width:100%}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.hints).toEqual([{ classes: ['find'], wide: true, boxed: true }]);
  expect(context.notes.colors).toEqual([]);
});

/** The thin ring that smooths the edge of a box with a shadow, on the desktop (`src/css/css-shadows.ts`). */
import { expect, it } from 'bun:test';
import { smoothShadows } from '../src/css/css-shadows.ts';

const smooth = (css: string) => smoothShadows([css])[0]!.replaceAll(', ', ',');

it('puts a ring in the color of the box over its shadow', () => {
  expect(smooth('.a{background:#fff;box-shadow:0 2px 8px #0003}')).toBe('.a{background:#fff;box-shadow:0 0 0 0.3px #fff,0 2px 8px #0003}');
  expect(smooth('.a{background:url(a.png) no-repeat #fff}.a.on{box-shadow:0 2px 8px #0003}')).toContain('.a.on{box-shadow:0 0 0 0.3px #fff,');
  // Of a gradient it is the first color.
  expect(smooth('.a{background:linear-gradient(to right, #223, red);box-shadow:0 2px 8px #0003}')).toContain('0 0 0 0.3px #223,');
  expect(smooth('.a{box-shadow:0 2px 8px #0003 !important;background:tan}')).toContain('0 0 0 0.3px tan,0 2px 8px #0003!important');
});

it('takes a color and a shadow from variables, where all they may be will do', () => {
  expect(smooth(':root{--card:#fff;--lift:0 2px 8px #0003}.dark{--card:#222}.a{background:var(--card);box-shadow:var(--lift)}'))
    .toContain('box-shadow:0 0 0 0.3px var(--card),var(--lift)');
  // `none` cannot stand beside another shadow, and one can see through this color.
  for (const css of [
    ':root{--lift:0 2px 8px #0003}.flat{--lift:none}.a{background:#fff;box-shadow:var(--lift)}',
    ':root{--card:#fff}.dark{--card:#fff3}.a{background:var(--card);box-shadow:0 2px 8px #0003}',
    '.a{background:var(--unknown);box-shadow:0 2px 8px #0003}',
  ]) {
    expect(smooth(css)).not.toContain('0.3px');
  }
});

it('has the color in a variable where the box is not always of the same one', () => {
  const css = smooth('.a{background:#fff;box-shadow:0 2px 8px #0003}.a:hover{box-shadow:0 4px 9px #0003}@media (prefers-color-scheme:dark){.a{background:#222}}.a.off{background:none}');
  expect(css).toContain('.a{background:#fff;box-shadow:0 0 0 0.3px var(--aw-fill,transparent),0 2px 8px #0003;--aw-fill:#fff}');
  expect(css).toContain('.a:hover{box-shadow:0 0 0 0.3px var(--aw-fill,transparent),0 4px 9px #0003}');
  expect(css).toContain('.a{background:#222;--aw-fill:#222}');
  expect(css).toContain('.a.off{background:none;--aw-fill:transparent}');
  // Only some of these are blue, so the others get no ring of that.
  expect(smooth('.b{box-shadow:0 2px 8px #0003}.b.main{background:blue}'))
    .toBe('.b{box-shadow:0 0 0 0.3px var(--aw-fill,transparent),0 2px 8px #0003}.b.main{background:blue;--aw-fill:blue}');
});

it('finds the color of a tag, and in another file of the app', () => {
  expect(smoothShadows(['.list button{box-shadow:0 1px 2px #0003}', 'button{background:#eee}'])[0]).toContain('0.3px #eee');
});

it('leaves alone what has no such edge', () => {
  for (const css of [
    '.a{background:#fff;box-shadow:inset 0 0 0 1px red}',
    '.a{background:#fff;box-shadow:none}',
    '.a{background:#fff8;box-shadow:0 2px 8px #0003}',
    '.a{box-shadow:0 2px 8px #0003}',
    // The box that a style adds is another one, and so is that of another component.
    '.a{box-shadow:0 2px 8px #0003}.a::before{background:red}',
    '.a:where([data-aw-s-one]){box-shadow:0 2px 8px #0003}.a:where([data-aw-s-two]){background:red}',
    '.a{background:#fff}@keyframes b{to{box-shadow:0 2px 8px #0003}}',
  ]) {
    expect(smooth(css)).not.toContain('0.3px');
  }
});

/** Repeating gradients, which Lynx draws nothing for, as plain ones (`src/css/css-repeats.ts`). */
import { expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../src/css/lynx-css.ts';

const native = (css: string) => toLynxCss(flatCss(`.a { ${css} }`));

it('makes one small picture of stripes in pixels, from the corner they start in', () => {
  const css = native('background-image: repeating-linear-gradient(45deg, #111 0 10px, #222 10px 20px)');
  expect(css).toContain('linear-gradient(45deg,#111 0%,#111 25%,#222 25%,#222 50%,#111 50%,#111 75%,#222 75%,#222 100%)');
  expect(css).toContain('background-size:28.2843px 28.2843px;background-position:0% 100%;background-repeat:repeat');
  expect(css).not.toContain('repeating-');
  expect(native('background-image: repeating-linear-gradient(-135deg, #111 0 1rem, #222 0 2rem)')).toContain('background-position:100% 0%');
});

it('has stripes that go straight fill the other side', () => {
  expect(native('background-image: repeating-linear-gradient(#111, #222 20px)'))
    .toContain('linear-gradient(#111 0%,#222 100%);background-size:100% 20px;background-position:0% 0%');
  expect(native('background-image: repeating-linear-gradient(to right, #111 5px 10px, #222 10px 25px)'))
    .toContain('linear-gradient(to right,#222 0%,#222 25%,#111 25%,#111 50%,#222 50%,#222 100%);background-size:20px 100%');
});

it('writes stops in percent out, and those in a tile of a known size', () => {
  expect(native('background-image: repeating-linear-gradient(90deg, #111 0 25%, #222 0 50%)'))
    .toContain('linear-gradient(90deg,#111 0%,#111 25%,#222 25%,#222 50%,#111 50%,#111 75%,#222 75%,#222 100%)');
  expect(native('background: repeating-conic-gradient(#111 0 25%, #222 0 50%) 50% / 20px 20px'))
    .toContain('conic-gradient(#111 0%,#111 25%,#222 25%,#222 50%,#111 50%,#111 75%,#222 75%,#222 100%);background-size:20px 20px');
  expect(native('background: repeating-linear-gradient(90deg, #111 0 10px, #222 0 20px) 0 0 / 40px 40px'))
    .toContain('linear-gradient(90deg,#111 0%,#111 25%,#222 25%,#222 50%,#111 50%,#111 75%,#222 75%,#222 100%);background-size:40px 40px');
});

it('gives each of several pictures its own size, and keeps the color', () => {
  const css = native('background: repeating-linear-gradient(0deg, var(--l) 0 1px, transparent 1px 25px), linear-gradient(#111, #222) #eee');
  expect(css).toContain('background-color:#eee');
  expect(css).toContain('background-size:100% 25px,auto;background-position:0% 100%,0% 0%');
  expect(css).toContain('linear-gradient(0deg,var(--l) 0%,var(--l) 4%,');
});

it('leaves what depends on the box as it is', () => {
  expect(native('background-image: repeating-linear-gradient(to top right, #111 0 10px, #222 10px 20px)')).toContain('repeating-linear-gradient(to top right');
});

it('knows the size that stands in the shorthand itself, for a plain gradient too', () => {
  const css = '.a { background: linear-gradient(#111 1px, transparent 1px); background-size: 20px 20px }';
  const context = cssContext([css]);
  expect(toLynxCss(flatCss(css), context)).toContain('#111 5%');
});

/** `@keyframes`: which of several with one name counts, and steps with a variable (`src/css/css-steps.ts`). */
import { expect, it } from 'bun:test';
import { withLastSteps } from '../src/css/css-steps.ts';
import { toLynxCss } from '../src/css/lynx-css.ts';

const START = 'animation-timing-function:steps(1,jump-both)';
const END = 'animation-timing-function:cubic-bezier(1.5,0.5,1.5,0.5)';

it('says a step with a variable twice, so that Lynx is never right on one', () => {
  expect(toLynxCss('@keyframes a { from { left: var(--x) } to { left: 0 } }')).toBe(`@keyframes a{0%{left:var(--x);${START}}0.01%{left:var(--x)}to{left:0}}`);
  expect(toLynxCss('@keyframes a { to { left: var(--x) } }')).toBe(`@keyframes a{99.99%{left:var(--x);${END}}100%{left:var(--x)}}`);
});

it('does so for each place of a step, and keeps its easing', () => {
  expect(toLynxCss('@keyframes a { 0%, 40% { left: var(--x); animation-timing-function: ease-in } to { left: 0 } }')).toBe(
    `@keyframes a{0%{left:var(--x);${START}}0.01%{left:var(--x);animation-timing-function:ease-in}`
    + `40%{left:var(--x);${START}}40.01%{left:var(--x);animation-timing-function:ease-in}to{left:0}}`,
  );
});

it('leaves the other steps as they are', () => {
  const css = '@keyframes a{from{left:0}to{left:4px}}.b{left:var(--x)}';
  expect(toLynxCss(css)).toBe(css);
});

it('keeps the last of the animations with one name, as a browser does and Lynx does not', () => {
  const [first, second, third] = withLastSteps([
    '.sheet{animation:rise 1s}@keyframes rise{from{top:9px}}',
    '@keyframes other{to{left:0}}',
    '.card{animation:rise 2s}@keyframes rise{from{opacity:0}}',
  ]);
  expect(first).toBe('.sheet{animation:rise 1s}');
  expect(second).toBe('@keyframes other{to{left:0}}');
  expect(third).toBe('.card{animation:rise 2s}@keyframes rise{from{opacity:0}}');
});

it('lets no animation in a condition, or for a single browser, take the place of one for all', () => {
  const plain = '@keyframes rise{from{top:9px}}';
  const still = '@media (prefers-reduced-motion:reduce){@keyframes rise{from{top:0}}}';
  expect(withLastSteps([plain, still])).toEqual([plain, still]);
  expect(withLastSteps([plain, '@-webkit-keyframes rise{from{top:1px}}'])).toEqual([plain, '']);
});

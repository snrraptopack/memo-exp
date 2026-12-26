/** The steps of an animation that take a value from a variable (`src/css/css-steps.ts`). */
import { expect, it } from 'bun:test';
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

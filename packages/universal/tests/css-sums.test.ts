/** A `calc()` where Lynx has none (`src/css/css-sums.ts`, `src/shared/sums.ts`). */
import { expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../src/css/lynx-css.ts';
import { isLostSum, withSumsWorkedOut, workOut } from '../src/shared/sums.ts';

function told(css: string) {
  const context = cssContext([css]);
  return { css: toLynxCss(flatCss(css), context), sums: context.notes.sums, moving: context.notes.moving };
}

it('works a sum out', () => {
  expect(workOut('calc(2 * (3 + 1) * 10ms)')).toBe('80ms');
  expect(workOut('calc(1s - 200ms)')).toBe('800ms');
  expect(workOut('clamp(0, 1.4, 1)')).toBe('1');
  expect(workOut('calc(-1 * 0.25turn + 10deg)')).toBe('-80deg');
  expect(workOut('calc(cos(60deg) * 20px)')).toBe('10px');
  expect(workOut('calc(1e3 / 4 - -1)')).toBe('251');
  // What only a browser could, or nothing.
  for (const sum of ['calc(50% + 10px)', 'calc(1px * 2px)', 'calc(1 / 0)', 'calc(var(--a) * 2)', 'calc(1 +)', 'calc(2']) {
    expect([sum, workOut(sum)]).toEqual([sum, undefined]);
  }
  expect(withSumsWorkedOut('scale(calc(1 / 4)) translate(calc(50% + 1px))')).toBe('scale(0.25) translate(calc(50% + 1px))');
});

it('knows where Lynx has nothing for one', () => {
  expect(isLostSum('width', '', 'calc(1px * 2)')).toBeFalse();
  expect(isLostSum('width', '', 'calc(sin(1) * 2px)')).toBeTrue();
  expect(isLostSum('opacity', '', 'calc(1 * 2)')).toBeTrue();
  expect(isLostSum('transform', 'translate(1px) rotate(', 'calc(1deg * 2)')).toBeTrue();
  expect(isLostSum('transform', 'rotate(1deg) translate(', 'calc(1px * 2)')).toBeFalse();
  expect(isLostSum('background', 'linear-gradient(red, hsl(calc(var(--a) * 1) ', 'calc(1% * 2)')).toBeTrue();
  // `gradients.ts` has those.
  expect(isLostSum('background', 'linear-gradient(hsl(calc(var(--a) * 1) 1% 2%) ', 'calc(1% * 2)')).toBeFalse();
});

it('gives the page those with a variable, with what is known of them until then', () => {
  const { css, sums, moving } = told('.a{opacity:calc(var(--i) * .2);animation-delay:calc(var(--i) * 80ms);width:calc(var(--i) * 1px)}:root{--i:2}');
  expect(css).toBe('.a{opacity:var(--aw-sum-0, 0.4);animation-delay:var(--aw-sum-1, 160ms);width:calc(var(--i)*1px)}:root{--i: 2}');
  expect(sums).toEqual([{ classes: ['a'], sums: { '--aw-sum-0': 'calc(var(--i)*.2)', '--aw-sum-1': 'calc(var(--i)*80ms)' } }]);
  expect(moving).toEqual(['--i']);
});

it('does so for a variable that holds a sum', () => {
  const { css, sums, moving } = told('.a{--d:calc(var(--i) * 1s)}.b{transition-delay:var(--d)}');
  expect(css).toContain('.b{transition-delay:var(--aw-sum-0)}');
  expect(sums).toEqual([{ classes: ['b'], sums: { '--aw-sum-0': 'var(--d)' } }]);
  expect(moving).toEqual(['--d', '--i']);
});

it('gives the page the sums in the steps of an animation, for the elements that have it', () => {
  const { css, sums } = told('.a{animation:turn 1s}@keyframes turn{to{opacity:calc(var(--i) * .1)}}');
  expect(css).toContain('100%{opacity:var(--aw-sum-0)}');
  expect(sums).toEqual([{ classes: ['a'], sums: { '--aw-sum-0': 'calc(var(--i)*.1)' } }]);
});

it('works out here what never changes, also in the steps of an animation', () => {
  expect(told('.a{transition-duration:calc(2 * 80ms)}@keyframes k{to{opacity:calc(var(--o) * 1)}}:root{--o:.5}').css).toMatch(/\.16s.*opacity:0?\.5/);
});

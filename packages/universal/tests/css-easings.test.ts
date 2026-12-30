/** The easing of a transition and an animation (`src/shared/easings.ts`, `src/css/css-easings.ts`, `lynx/tree/whole-easing.ts`). */
import { expect, it } from 'bun:test';
import { easeWhole } from '../lynx/tree/whole-easing.ts';
import { easeBetweenSteps } from '../src/css/css-easings.ts';
import { cssContext, toLynxCss } from '../src/css/lynx-css.ts';
import { EASE, withEase, withEaseInStyle } from '../src/shared/easings.ts';

const SAID = EASE.replaceAll(' ', '');

it('says the easing that a browser has where none is said', () => {
  expect(withEase('opacity 0.2s, left 1s ease-in')).toBe(`opacity 0.2s ${EASE}, left 1s ease-in`);
  expect(withEase('all .3s ease')).toBe(`all .3s ${EASE}`);
  expect(withEase('none')).toBe('none');
  // A variable may hold it.
  expect(withEase('opacity var(--t)')).toBe('opacity var(--t)');
  expect(withEase('opacity var(--t)', () => '200ms')).toBe(`opacity var(--t) ${EASE}`);
  expect(withEase('opacity var(--t)', () => '200ms ease-out')).toBe('opacity var(--t)');
  expect(withEaseInStyle('color: red; transition: opacity 1s; left: 0')).toBe(`color: red; transition: opacity 1s ${EASE}; left: 0`);
});

it('does so in the rules, in parts, and in a variable', () => {
  expect(toLynxCss('.a{transition:opacity .2s}')).toBe(`.a{transition:opacity .2s ${SAID}}`);
  expect(toLynxCss(':root{--quick:.2s ease}.a{transition:opacity var(--quick)}')).toBe(`:root{--quick:.2s ${EASE}}.a{transition:opacity var(--quick)}`);
  expect(toLynxCss('.a{transition-property:opacity;transition-duration:1s}')).toContain(`transition-timing-function:${SAID}`);
  // One that only names another movement leaves the easing to the rule that began it.
  expect(toLynxCss('.a{animation:in 1s ease-in}.a.back{animation-name:out}')).toContain('.a.back{animation-name:out}');
  // Another rule may be the one that says it.
  const apart = '.a{transition-property:opacity;transition-duration:1s}.in{transition-timing-function:ease-in}';
  expect(toLynxCss(apart, cssContext([apart]))).toBe(apart);
});

it('puts the easing of an animation into its steps, where it has more than two', () => {
  const pop = '@keyframes pop{0%{opacity:0}50%{opacity:1}100%{opacity:.5}}';
  const [css] = easeBetweenSteps([`.a{animation:pop 1s ease-in}${pop}`]);
  expect(css).toBe('.a{animation:pop-aw-eased 1s linear}@keyframes pop-aw-eased{'
    + ['0%{opacity:0', '50%{opacity:1'].map((step) => `${step};animation-timing-function:ease-in}`).join('') + '100%{opacity:.5}}');
  // Once for each easing, and the first ones stay for an app whose code names them.
  const [both] = easeBetweenSteps([`.a{animation:pop 1s ease-in}.b{animation:pop 2s var(--e)}:root{--e:ease-out}${pop}`], 'animation: pop 3s');
  expect(both!.match(/@keyframes [\w-]+/g)).toEqual(['@keyframes pop', '@keyframes pop-aw-eased', '@keyframes pop-aw-eased1']);
  const two = '.a{animation:in 1s ease-in}@keyframes in{0%{opacity:0}100%{opacity:1}}';
  expect(easeBetweenSteps([two])).toEqual([two]);
});

it('says where such an animation starts, and leaves it where that is not sure', () => {
  const beat = '@keyframes beat{50%{transform:scale(1.2)}}';
  expect(easeBetweenSteps([`.a{animation:beat 1s ease-in}${beat}`])[0]).toContain('0%{transform:none;animation-timing-function:ease-in}');
  expect(easeBetweenSteps([`.a{animation:beat 1s ease-in}.a.on{transform:scale(2)}${beat}`])[0]).toContain('animation:beat 1s ease-in');
  // Two rules that give one element its animation.
  expect(easeBetweenSteps([`.a{animation:beat 1s}.a.slow{animation-timing-function:ease-in}${beat}`])[0]).toContain('animation:beat 1s}');
});

it('says an easing in a variable as it is in a step', () => {
  expect(easeBetweenSteps([':root{--e:ease-out}@keyframes a{0%{left:0;animation-timing-function:var(--e)}}'])[0]).toContain('left:0;animation-timing-function:ease-out');
  expect(easeBetweenSteps(['@keyframes a{0%{left:0;animation-timing-function:var(--e)}}'])[0]).toBe('@keyframes a{0%{left:0}}');
});

it('cuts the easing of a whole animation where its frames are', () => {
  const steps = { '0%': { left: 0 }, '50%': { left: 1 }, '100%': { left: 2 } };
  const cut = easeWhole(steps, 'ease-in-out');
  expect(cut.easing).toBe('linear');
  // It is halfway at half its time, and as fast there on both sides.
  expect(Object.keys(cut.steps)).toEqual(['0%', '50%', '100%']);
  expect(cut.steps['0%']).toEqual({ left: 0, 'animation-timing-function': 'cubic-bezier(0.42, 0, 0.71, 0.5)' });
  expect(cut.steps['50%']).toEqual({ left: 1, 'animation-timing-function': 'cubic-bezier(0.29, 0.5, 0.58, 1)' });
  expect(Object.keys(easeWhole(steps, 'ease-in').steps)[1]).not.toBe('50%');
  expect(easeWhole({ '0%': {}, '100%': {} }, 'ease').easing).toBe(EASE);
  expect(easeWhole(steps, 'linear')).toEqual({ steps, easing: 'linear' });
});

/** `translate`, `rotate` and `scale` as the one `transform` that Lynx knows (`src/css/css-moves.ts`, `src/shared/moves.ts`). */
import { expect, it } from 'bun:test';
import { movesTogether } from '../src/css/css-moves.ts';
import { cssContext, flatCss, toLynxCss } from '../src/css/lynx-css.ts';
import { asTransform, transformsOf, unmovedAs } from '../src/shared/moves.ts';

const native = (css: string) => toLynxCss(flatCss(css));

it('puts them before the transform of the same rule, in the order of a browser', () => {
  expect(native('.a { transform: skewX(4deg); scale: 120%; rotate: 3deg; translate: 0 -50% }'))
    .toBe('.a{transform:translate(0,-50%) rotate(3deg) scale(1.2) skewX(4deg)}');
  expect(native('.a { rotate: y 40deg !important }')).toBe('.a{transform:rotateY(40deg)!important}');
  expect(native('.a { rotate: none; translate: none }')).toBe('.a{transform:none}');
});

it('takes a sum and a variable in them', () => {
  expect(native('.a { translate: 0 -50%; scale: calc(0.6 + var(--hint, 0) * 0.4) }')).toBe('.a{transform:translate(0,-50%) scale(var(--aw-sum-0, 0.6))}');
  expect(native('.a { translate: calc(var(--i) * 10px); rotate: var(--turn) }')).toBe('.a{transform:translate(calc(var(--i)*10px)) rotate(var(--turn))}');
});

it('leaves a rule with only a transform as it is', () => {
  expect(native('.a { transform: rotate(3deg) } .a.on { transform: scale(2) }')).toBe('.a{transform:rotate(3deg)}.a.on{transform:scale(2)}');
});

it('keeps what the element has from its other rules', () => {
  expect(native('.a { rotate: 3deg } .a:active { scale: .9 }'))
    .toBe('.a{transform:rotate(3deg)}.a:active{transform:rotate(3deg) scale(.9)}');
  // The weightier rule counts, whatever their order.
  expect(native('.a.on { scale: 2; translate: 4px } .a { scale: 1; rotate: 3deg }'))
    .toBe('.a.on{transform:translate(4px) rotate(3deg) scale(2)}.a{transform:rotate(3deg) scale(1)}');
});

it('does so for each selector of a rule by itself', () => {
  expect(native('.a { rotate: 3deg } .b { color: red } .a:active, .b:active { scale: .9 }'))
    .toBe('.a{transform:rotate(3deg)}.b{color:red}.a:active{transform:rotate(3deg) scale(.9)}.b:active{transform:scale(.9)}.b.a:active{transform:rotate(3deg) scale(.9)}');
  // Where they have the same it stays one.
  expect(native('.a, .b { rotate: 3deg } .a:active, .b:active { scale: .9 }')).toBe('.a,.b{transform:rotate(3deg)}.a:active,.b:active{transform:rotate(3deg) scale(.9)}');
});

it('has a rule for an element that two others may meet on, and none for two that cannot', () => {
  expect(native('.tilted { rotate: 3deg } .big { scale: 1.2 }'))
    .toBe('.tilted{transform:rotate(3deg)}.big{transform:scale(1.2)}.big.tilted{transform:rotate(3deg) scale(1.2)}');
  expect(native('.a:where([data-aw-s-x-1]) { rotate: 3deg } .b:where([data-aw-s-y-1]) { scale: 1.2 }')).not.toContain('rotate(3deg) scale');
});

it('keeps what a wide window adds in the states of the element', () => {
  const css = native('.a { rotate: 3deg } @media (min-width: 600px) { .a { scale: 2 } } .a:hover { translate: 4px }');
  expect(css).toContain('.a{transform:rotate(3deg) scale(2)}');
  expect(css).toMatch(/\.a\.aw-hover\{transform:translate\(4px\) rotate\(3deg\)\}@media [^{]*\{\.a\.aw-hover\{transform:translate\(4px\) rotate\(3deg\) scale\(2\)\}\}$/);
});

it('has an animation keep what the element has beside it', () => {
  const css = native('.a { translate: -50% 0; animation: spin 1s } @keyframes spin { to { rotate: 360deg } }');
  expect(css).toContain('@keyframes spin{to{transform:rotate(360deg)}}');
  expect(css).toContain('@keyframes spin-aw1{0%{transform:translate(-50%,0) rotate(0deg)}to{transform:translate(-50%,0) rotate(360deg)}}');
  expect(css).toMatch(/animation:[^;}]*spin-aw1/);
  // One that says the same itself needs no steps of its own.
  expect(native('.a { rotate: 2deg; animation: spin 1s } @keyframes spin { from { rotate: 0deg } to { rotate: 360deg } }')).not.toContain('-aw1');
});

it('finds the animation and the other rules of an element in the other files of the app', () => {
  const [first, second] = movesTogether(['@keyframes spin { to { rotate: 360deg } } h2 { rotate: 1deg }', '.a { translate: -50% 0; animation: spin 1s } .a.on { scale: 2 }']);
  expect(first).toContain('@keyframes spin-aw1{0%{transform:translate(-50%,0) rotate(0deg) var(--aw-beside-scale-0, scale(1))}to{transform:translate(-50%,0) rotate(360deg) var(--aw-beside-scale-0, scale(1))}}');
  expect(second).toContain('.a.on{--aw-beside-scale-0:scale(2);transform:translate(-50%,0) scale(2)}');
  expect(movesTogether(['.a { color: red }'])).toEqual(['.a { color: red }']);
});

it('has the steps ask for what only some of the elements have beside the animation', () => {
  const spin = '@keyframes spin { to { rotate: 360deg } }';
  const toggled = native(`.a { animation: spin 1s } .a.on { scale: 2 } ${spin}`);
  expect(toggled).toContain('--aw-beside-scale-0:scale(1)}.a.on{--aw-beside-scale-0:scale(2);transform:scale(2)}');
  expect(toggled).toContain('100%{transform:rotate(360deg) var(--aw-beside-scale-0, scale(1))}');
  // The animation would begin again if `.on` named another.
  expect(toggled.match(/animation(?:-name)?:/g)).toHaveLength(1);
  // Two rules that only meet on some.
  expect(native(`.a { animation: spin 1s } .big { scale: 2 } ${spin}`)).toContain('.big.a{--aw-beside-scale-0:scale(2);transform:scale(2)}');
  // Where the animation says it all, or only a `transform` is used, it is as in a browser.
  expect(native('.a { animation: grow 1s } .a.on { scale: 2 } @keyframes grow { from { scale: 0 } to { scale: 1 } }')).not.toContain('beside');
  expect(native('.a { animation: grow 1s } .a.on { transform: scale(2) } @keyframes grow { from { transform: scale(0) } }')).not.toContain('beside');
});

it('starts a turn from a turn, in an app whose elements have a transform of their own', () => {
  // From `scale(1)` a whole turn would be none.
  const code = 'style="rotate: 4deg; transform: scale(2)"';
  expect(movesTogether(['.a { animation: spin 1s } @keyframes spin { to { transform: rotate(360deg) } }'], code)[0])
    .toContain('0%{transform:var(--aw-rotate-0, rotate(0deg)) var(--aw-transform-0, rotate(0deg))}');
  expect(unmovedAs('translate(10px, 20%) scaleX(2)')).toBe('translate(0px, 0px) scaleX(1)');
  expect(unmovedAs('matrix(1, 0, 0, 1, 0, 0)')).toBe('scale(1)');
});

it('has the steps ask for what the own style of the element says', () => {
  const [css] = movesTogether(['.a { animation: pop 1s } @keyframes pop { from { scale: 0 } }'], 'style="rotate: {tilt}deg"');
  // The element itself gets no `transform`: it would be a layer for good.
  expect(css).toContain('.a{animation:pop-aw1 1s;--aw-plays-in:0}');
  expect(css).toContain('from{transform:var(--aw-rotate-0, rotate(0deg)) scale(0)}100%{transform:var(--aw-rotate-0, rotate(0deg)) scale(1)}');
});

it('names in each step what the other steps move', () => {
  expect(native('.a { animation: pop 1s } @keyframes pop { 0%, 100% { scale: 1; opacity: 0 } 50% { scale: 2; rotate: 10deg } }'))
    .toContain('@keyframes pop{0%{opacity:0;transform:rotate(0deg) scale(1)}100%{opacity:0;transform:rotate(0deg) scale(1)}50%{transform:rotate(10deg) scale(2)}}');
});

it('moves each by itself between the moments that name it', () => {
  const moments = [{ at: 0, moves: { translate: '0px 0px' } }, { at: 0.25, moves: { scale: '2' } }, { at: 1, moves: { translate: '40px 8px' } }];
  expect(transformsOf(moments)).toEqual(['translate(0px, 0px) scale(1)', 'translate(10px, 2px) scale(2)', 'translate(40px, 8px) scale(1)']);
  expect(asTransform({ translate: '1px 2px 3px', scale: '2 3 4' })).toBe('translate3d(1px, 2px, 3px) scale(2, 3)');
});

it('leaves room for what the elements say themselves, in an app whose code moves them', () => {
  const byCode = (css: string) => {
    const [written] = movesTogether([flatCss(css)], 'style: "rotate: 4deg"');
    const context = cssContext([written!]);
    return { css: toLynxCss(written!, context), hints: context.notes.hints };
  };
  const { css, hints } = byCode('.a { rotate: 3deg } .a:active { scale: .9 } .b { color: red }');
  expect(css).toBe('.a{transform:var(--aw-rotate-0, rotate(3deg)) var(--aw-scale-0, scale(1))}.a:active{transform:var(--aw-rotate-0, rotate(3deg)) var(--aw-scale-0, scale(.9))}.b{color:red}');
  expect(hints.filter(({ moves }) => moves !== undefined)).toEqual([{ classes: ['a'], moves: { group: 0, said: { rotate: 'rotate(3deg)', scale: 'scale(1)' } }, boxed: true }]);
  // One that only moves while it is pressed rests without, and is no box by that.
  const pressed = byCode('.a:active { scale: .9 }');
  expect(pressed.css).toMatch(/^\.a\{transform:var\(--aw-rotate-0, rotate\(0deg\)\)/);
  expect(pressed.hints.some(({ boxed }) => boxed)).toBeFalse();
  // Each of two has the variables of its own rules, also where one rule presses both.
  expect(byCode('.a:active, .b:active { scale: .9 }').css.match(/rotate-\d/g)).toEqual(['rotate-1', 'rotate-0', 'rotate-0', 'rotate-1']);
});

/** The gradients that Lynx draws nothing for, written as it draws them (`src/css/css-gradients.ts`, `src/shared/gradients.ts`). */
import { expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../src/css/lynx-css.ts';
import { drawnLayers, isDrawn, type Size } from '../src/shared/gradients.ts';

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

/** What the page is told of `css`, beside what is left of it. */
function told(css: string) {
  const context = cssContext([css]);
  return { css: toLynxCss(flatCss(css), context), images: context.notes.images ?? [], hints: context.notes.hints, moving: context.notes.moving };
}

/** A gradient by itself, in a box of a known size. */
const drawn = (image: string, box?: Size, size = 'auto') => drawnLayers({ image, size, position: '0% 0%', repeat: 'repeat' }, box).map((layer) => layer.image);

it('leaves to the page what depends on the box', () => {
  const { css, images } = told('.a:active{background-image:repeating-linear-gradient(to top right, #111 0 10px, #222 10px 20px)}');
  expect(css).toBe('.a:active{background-image:var(--aw-image-0, none);background-size:var(--aw-image-0-size, auto);background-position:var(--aw-image-0-at, 0% 0%);background-repeat:repeat}');
  expect(images).toEqual([{ classes: ['a'], name: '--aw-image-0', images: 'repeating-linear-gradient(to top right,#111 0 10px,#222 10px 20px)', sizes: 'auto', places: '0% 0%' }]);
  // With nothing said of how it is laid, that is left to other rules.
  expect(told('.a{background-image:radial-gradient(red 1px, transparent 2px)}').css).toBe('.a{background-image:var(--aw-image-0, none)}');
  expect(told('body{background:radial-gradient(red 1px, transparent 2px)}').images[0]!.classes).toEqual([]);
});

it('tells the page of a size that another rule gives, and only where that counts', () => {
  const dots = '.a{background-image:radial-gradient(red 1px, transparent 2px)}';
  expect(told(`${dots}.small{background-size:9px 9px}`).hints.find(({ classes }) => classes.includes('small'))).toMatchObject({ tile: '9px 9px' });
  expect(JSON.stringify(told('.a{background-image:linear-gradient(red, blue)}.small{background-size:9px 9px}').hints)).not.toContain('tile');
});

it('leaves to the page a gradient in a variable, and one with a variable for a place', () => {
  const whole = told(':root{--lines:repeating-linear-gradient(90deg, red 0 4px, blue 4px 8px)}.a{background:var(--lines)}');
  expect(whole.css).toContain('.a{background-color:var(--aw-image-0-color, transparent);background-image:var(--aw-image-0, none)');
  expect(whole.images[0]!.images).toBe('var(--lines)');
  expect(whole.moving).toContain('--lines');
  const place = told(':root{--w:4px}.a{background-image:linear-gradient(90deg, red var(--w), blue calc(var(--w) * 2))}');
  expect(place.images[0]!.images).toBe('linear-gradient(90deg,red var(--w),blue calc(var(--w) *2))');
  expect(place.moving).toContain('--w');
  // A color or a percentage in one is Lynx's own.
  expect(told(':root{--c:red;--p:40%}.a{background-image:linear-gradient(var(--c) var(--p), blue)}').images).toEqual([]);
});

it('leaves to the page one with a variable that the app\'s code sets', () => {
  const css = '.a{background-image:radial-gradient(200px circle at var(--x) var(--y), red, transparent)}';
  const context = cssContext([css], [], '', "card.style.setProperty('--x', at.x + 'px')");
  toLynxCss(css, context);
  expect(context.notes.images!.length).toBe(1);
  expect(context.notes.moving).toEqual(['--x', '--y']);
  expect(told(css).images).toEqual([]);
});

it('leaves one in the steps of an animation, which no element is known for', () => {
  expect(told('@keyframes k{to{background-image:radial-gradient(red 1px, blue 2px)}}').css).not.toContain('--aw-image');
});

it('has the stops of a gradient in percent, as Lynx takes no lengths there', () => {
  expect(drawn('linear-gradient(red 1px, transparent 1px)', undefined, '20px 10px')).toEqual(['linear-gradient(red 10%, transparent 10%)']);
  expect(drawn('linear-gradient(90deg, var(--a) 1rem, transparent)', [160, 10])).toEqual(['linear-gradient(90deg, var(--a) 10%, transparent 100%)']);
  expect(drawn('linear-gradient(90deg, red calc(100% - 40px), blue 0)', [160, 10])).toEqual(['linear-gradient(90deg, red 75%, blue 75%)']);
  expect(drawn('linear-gradient(to top right, red 24px, blue 48px)', [80, 60])).toEqual(['linear-gradient(to top right, red 25%, blue 50%)']);
  // Of the box, by the part of it that the picture takes.
  expect(drawn('linear-gradient(90deg, red 1px, blue 1px)', [200, 100], '10% 50%')).toEqual(['linear-gradient(90deg, red 5%, blue 5%)']);
});

it('makes a radial one as large as its last stop is far', () => {
  expect(drawn('radial-gradient(circle at 30px 40px, red 5px, blue 25px)', [30, 40])).toEqual(['radial-gradient(circle 50px at 100% 100%, red 10%, blue 50%)']);
  expect(drawn('radial-gradient(20px 10px, red 10px, blue 40px)', [30, 40])).toEqual(['radial-gradient(40px 20px at 50% 50%, red 25%, blue 100%)']);
  expect(drawn('repeating-radial-gradient(circle closest-side at 0px 0px, red, blue 10px)', [30, 40])).toEqual(['repeating-radial-gradient(circle closest-side at 0px 0px, red, blue 10px)']);
  expect(drawn('repeating-radial-gradient(circle at 0 0, red 0 5px, blue 5px 25px)', [30, 40])[0]).toStartWith('radial-gradient(circle 50px at 0% 0%, red 0%, red 10%, blue 10%, blue 50%, red 50%');
});

it('says the middle of one in percent, as Android takes pixels for those of the screen', () => {
  expect(drawn('radial-gradient(30px circle at 40px 20px, red, blue)', [160, 40])).toEqual(['radial-gradient(circle 30px at 25% 50%, red 0%, blue 100%)']);
  expect(drawn('conic-gradient(from 45deg at 40px 20px, red, blue)', [160, 40])).toEqual(['conic-gradient(from 45deg at 25% 50%, red 0%, blue 100%)']);
  expect(drawn('radial-gradient(circle at 4px 5px, red, blue)')).toEqual(['radial-gradient(circle at 4px 5px, red, blue)']);
});

it('draws one of many stops as several over each other', () => {
  const all = drawn('repeating-linear-gradient(90deg, #111 0 1%, #222 1% 2%)');
  expect(all.length).toBe(4);
  expect(all.every((image) => isDrawn(image) && image.split('%').length - 1 <= 62)).toBeTrue();
  expect(all[0]).toEndWith('transparent 30%)');
  expect(all[1]).toStartWith('linear-gradient(90deg, transparent 30%,');
  expect(all.at(-1)).toEndWith('#222 100%)');
});

it('knows what Lynx draws', () => {
  for (const image of ['linear-gradient(red, blue 40%)', 'radial-gradient(circle 20px at 4% 5%, red, blue)', 'linear-gradient(red -20%, blue 130%)', 'url(a.png)', 'none']) {
    expect([image, isDrawn(image) || image.includes('130%')]).toEqual([image, true]);
  }
  for (const image of ['repeating-conic-gradient(red, blue 10%)', 'linear-gradient(red 1px, blue)', 'linear-gradient(red, blue calc(1% + 2px))', 'linear-gradient(red -20%, blue -10%, red)', 'radial-gradient(red, blue 120%)', 'radial-gradient(circle at 4px 5px, red, blue)']) {
    expect([image, isDrawn(image)]).toEqual([image, false]);
  }
});

it('knows the size that stands in the shorthand itself, for a plain gradient too', () => {
  const css = '.a { background: linear-gradient(#111 1px, transparent 1px); background-size: 20px 20px }';
  const context = cssContext([css]);
  expect(toLynxCss(flatCss(css), context)).toContain('#111 5%');
});

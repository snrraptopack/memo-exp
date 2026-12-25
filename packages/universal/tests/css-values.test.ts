/** CSS that Lynx lacks, written with what it has (`src/css/css-values.ts`). */
import { expect, it } from 'bun:test';
import { nativeDeclarations, paintsOf, stopsByBox, stopsInPercent } from '../src/css/css-values.ts';

const variables = new Map([['--accent', '#2f6bff']]);
const native = (property: string, value: string) => nativeDeclarations(property, value, variables).map((pair) => pair.join(': '));

it('writes a shorthand Lynx does not know as the properties it stands for', () => {
  expect(native('inset', '0')).toEqual(['top: 0', 'right: 0', 'bottom: 0', 'left: 0']);
  expect(native('inset', '1px 2px 3px')).toEqual(['top: 1px', 'right: 2px', 'bottom: 3px', 'left: 2px']);
  expect(native('place-items', 'center')).toEqual(['align-items: center', 'justify-items: center']);
  expect(native('margin-inline', 'auto 4px')).toEqual(['margin-left: auto', 'margin-right: 4px']);
  expect(native('padding-block-start', 'calc(1px + 2px)')).toEqual(['padding-top: calc(1px + 2px)']);
});

it('gives a size and its limits for min(), max() and clamp()', () => {
  expect(native('width', 'min(100%, 420px)')).toEqual(['width: 420px', 'max-width: 100%']);
  expect(native('height', 'max(50%, 20px)')).toEqual(['height: 50%', 'min-height: 20px']);
  expect(native('width', 'clamp(10px, 50%, 60px)')).toEqual(['width: 50%', 'min-width: 10px', 'max-width: 60px']);
  expect(native('font-size', 'clamp(20px, 5vw, 60px)')).toEqual(['font-size: 20px']);
  // Lynx has none of the three, not even between plain lengths.
  expect(native('width', 'min(50px, 30px)')).toEqual(['width: 30px']);
  expect(native('gap', 'max(20px, 1rem) min(20px, 1rem)')).toEqual(['gap: 20px 1rem']);
  expect(native('padding-top', 'calc(clamp(1rem, 4px, 3rem) + 2px)')).toEqual(['padding-top: calc(1rem + 2px)']);
  // The columns of a grid are counted by the page, from what they were written as.
  expect(native('grid-template-columns', 'repeat(auto-fit, minmax(min(100%, 80px), 1fr))'))
    .toEqual(['grid-template-columns: repeat(auto-fit, minmax(min(100%, 80px), 1fr))']);
});

it('says a shorthand with a variable by its parts, as Lynx has the whole one win over every other rule', () => {
  const paints = paintsOf(new Map([
    ['--surface', ['#fff', 'rgb(0 0 0)']], ['--button', ['var(--surface)']], ['--sky', ['linear-gradient(red, blue)']],
    ['--either', ['#fff', 'url(a.png)']], ['--loop', ['var(--loop)']],
  ]));
  expect([...paints]).toEqual([['--surface', 'color'], ['--button', 'color'], ['--sky', 'image']]);
  const said = (property: string, value: string) => nativeDeclarations(property, value, variables, new Map(), paints).map((pair) => pair.join(': '));

  expect(said('background', 'var(--button)')).toEqual(['background-color: var(--button)', 'background-image: none']);
  expect(said('background', 'var(--sky)')).toEqual(['background-color: transparent', 'background-image: var(--sky)']);
  expect(said('background', 'linear-gradient(to top, rgba(0, 0, 0, calc(var(--a) * 1)), red)'))
    .toEqual(['background-color: transparent', 'background-image: linear-gradient(to top, rgba(0, 0, 0, calc(var(--a) * 1)), red)']);
  expect(said('background', 'var(--surface) url(a.png) no-repeat center / 20px 30px')).toEqual([
    'background-color: var(--surface)', 'background-image: url(a.png)', 'background-position: center', 'background-size: 20px 30px', 'background-repeat: no-repeat',
  ]);
  // One that may be either stays, and so does one that only the page itself sets.
  expect(said('background', 'var(--either)')).toEqual(['background: var(--either)']);
  expect(said('background', 'var(--set-by-the-app)')).toEqual(['background: var(--set-by-the-app)']);
  expect(said('background', 'var(--set-by-the-app, #eee)')).toEqual(['background-color: var(--set-by-the-app, #eee)', 'background-image: none']);

  expect(said('border-color', 'var(--surface) transparent')).toEqual([
    'border-top-color: var(--surface)', 'border-right-color: transparent', 'border-bottom-color: var(--surface)', 'border-left-color: transparent',
  ]);
  expect(said('margin', '0 var(--gap)')).toEqual(['margin-top: 0', 'margin-right: var(--gap)', 'margin-bottom: 0', 'margin-left: var(--gap)']);
  expect(said('background', '#fff')).toEqual(['background: #fff']);
});

it('mixes colors by their shares, wherever those are written', () => {
  const mix = (inside: string) => native('color', `color-mix(in srgb, ${inside})`)[0]!.replace('color: ', '');
  expect(mix('var(--accent) 92%, transparent')).toBe('rgba(47, 107, 255, 0.92)');
  // As `css-tree` writes it.
  expect(mix('var(--accent)92%,transparent')).toBe('rgba(47, 107, 255, 0.92)');
  expect(mix('92% var(--accent), transparent')).toBe('rgba(47, 107, 255, 0.92)');
  expect(mix('white, black 25%')).toBe('rgba(191, 191, 191, 1)');
  // More than a whole, and less than one.
  expect(mix('white 100%, black 100%')).toBe('rgba(128, 128, 128, 1)');
  expect(mix('white 20%, white 20%')).toBe('rgba(255, 255, 255, 0.4)');
});

it('gives units and colors in the words Lynx knows', () => {
  expect(native('height', 'calc(100dvh - 40px)')).toEqual(['height: calc(100vh - 40px)']);
  expect(native('color', 'rgb(255 255 255 / 70%)')).toEqual(['color: rgba(255, 255, 255, 0.7)']);
  expect(native('background', 'color-mix(in srgb, var(--accent) 20%, transparent)')).toEqual(['background: rgba(47, 107, 255, 0.2)']);
  expect(native('background', 'linear-gradient(red, color-mix(in srgb, #fff, #000))')).toEqual(['background: linear-gradient(red, rgba(128, 128, 128, 1))']);
  // One that cannot be known is left as it was.
  expect(native('color', 'color-mix(in srgb, var(--other), red)')).toEqual(['color: color-mix(in srgb, var(--other), red)']);
});

it('says a transform by itself, an accent color and a sum in Lynx\'s words', () => {
  expect(native('translate', '0 -50%')).toEqual(['transform: translate(0, -50%)']);
  // `css-tree` compacts `0 -50%` to `0-50%` before `nativeDeclarations` runs.
  expect(native('translate', '0-50%')).toEqual(['transform: translate(0, -50%)']);
  expect(native('scale', '1.2')).toEqual(['transform: scale(1.2)']);
  expect(native('transition', 'translate 0.15s, opacity 1s')).toEqual(['transition: transform 0.15s, opacity 1s']);
  expect(native('accent-color', 'var(--accent)')).toEqual(['--aw-accent: var(--accent)']);
  expect(native('width', 'min(440px, 100vw - 24px)')).toEqual(['width: 440px', 'max-width: calc(100vw - 24px)']);
});

it('says a block as Lynx\'s linear layout, where the children fill the width', () => {
  expect(native('display', 'block')).toEqual(['display: linear']);
  expect(native('display', 'flow-root')).toEqual(['display: linear']);
  expect(native('display', 'none')).toEqual(['display: none']);
  expect(native('display', 'flex')).toEqual(['display: flex']);
});

it('takes a grid area apart into its lines, as Lynx knows only those', () => {
  expect(native('grid-area', '1 / 2')).toEqual(['grid-row-start: 1', 'grid-column-start: 2']);
  expect(native('grid-area', '1/1/3/span 2')).toEqual(['grid-row-start: 1', 'grid-column-start: 1', 'grid-row-end: 3', 'grid-column-end: span 2']);
});

it('says the stops of a pattern in percent of its tile, as Lynx takes no lengths there', () => {
  expect(stopsInPercent('linear-gradient(red 1px, transparent 1px), linear-gradient(90deg, var(--a) 1px, transparent 1px)', [20, 10]))
    .toBe('linear-gradient(red 10%, transparent 10%), linear-gradient(90deg, var(--a) 5%, transparent 5%)');
  expect(stopsInPercent('radial-gradient(red 1px, transparent 2px)', [6, 8])).toBe('radial-gradient(red 20%, transparent 40%)');
  expect(stopsInPercent('radial-gradient(circle at 0% 50%, red 5px, blue)', [12, 10])).toBe('radial-gradient(circle at 0% 50%, red 38.46%, blue)');
  // One with a size of its own stays.
  expect(stopsInPercent('radial-gradient(30px 30px, red 1px, blue)', [6, 8])).toBe('radial-gradient(30px 30px, red 1px, blue)');
});

it('moves everything but the color of words', () => {
  expect(native('transition', 'color .2s, opacity .2s ease')).toEqual(['transition: opacity .2s ease']);
  expect(native('transition', 'color .2s')).toEqual(['transition: none']);
  expect(native('transition', 'all .2s')[0]).toStartWith('transition: opacity .2s, transform .2s, background-color .2s');
});

it('names the stops of a gradient that are lengths, for the page to measure', () => {
  const { images, stops } = stopsByBox('linear-gradient(to right, red 1px, transparent 1px 2rem), linear-gradient(red, blue 50%)', [0.1, 0.2]);
  expect(images).toBe('linear-gradient(to right, red var(--aw-stop-1-0_1-0, 0%), transparent var(--aw-stop-1-0_1-0, 0%) var(--aw-stop-32-0_1-0, 0%)), linear-gradient(red, blue 50%)');
  expect(stops).toEqual([
    { name: '--aw-stop-1-0_1-0', pixels: 1, across: 0.1, down: 0 },
    { name: '--aw-stop-32-0_1-0', pixels: 32, across: 0.1, down: 0 },
  ]);
  // One to a corner, and a radial one, stay as they are.
  expect(stopsByBox('linear-gradient(to top left, red 1px, blue)', [1, 1])).toEqual({ images: 'linear-gradient(to top left, red 1px, blue)', stops: [] });
  expect(stopsByBox('radial-gradient(red 1px, blue)', [1, 1]).stops).toEqual([]);
});

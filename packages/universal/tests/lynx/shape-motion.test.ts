/** How shapes move by `transition`, `animation` and `animate()` (`elements/svg/shape-motion.ts`), frame by frame. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { dropOtherSteps } from '../../src/css/css-drawings.ts';
import { drawn, endPage, flushPage, html, notesOf, shape, startPage, styled, type Node } from './drawn-page';

await import('../../elements/svg/shape-motion');
await import('../../elements/svg/path-measure');

const CODE = '["circle", ["class", "bar"]]';

let now = 0;
let frames: (() => void)[] = [];
const { performance } = globalThis;
beforeEach(() => {
  startPage();
  now = 1000;
  frames = [];
  stubGlobal('performance', { now: () => now });
  stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
});
afterEach(() => {
  endPage();
  globalThis.performance = performance;
});

/** Let `time` pass, and draw the frame that comes then. Gives how many frames were asked for. */
function pass(time: number): number {
  now += time;
  const asked = frames;
  frames = [];
  asked.forEach((callback) => callback());
  flushPage();
  return asked.length;
}

/** One value of the first shape as Lynx has it, or of the drawing itself. */
function valueOf(svg: Node, name: string, of = '(?!svg)\\w+'): string | undefined {
  return new RegExp(`<${of}\\b[^>]*?\\s${name}="([^"]*)"`).exec(drawn(svg))?.[1];
}

it('goes from one value to the next, and asks for frames only until it is there', () => {
  const page = styled('.bar { stroke-dashoffset: 100px; transition: stroke-dashoffset 1s linear } .on { stroke-dashoffset: 0 }', CODE);
  const svg = html('svg', {}, page);
  const bar = shape('circle', { class: 'bar' }, svg);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('100');
  expect(pass(16)).toBe(0);

  bar.className = 'bar on';
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('100');
  pass(250);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('75');
  pass(500);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('25');
  pass(300);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('0');
  expect(pass(16)).toBe(0);
});

it('turns back from where it is, in the time that it came', () => {
  const page = styled('.bar { opacity: 0; transition: opacity 1s linear } .on { opacity: 1 }', CODE);
  const svg = html('svg', {}, page);
  const bar = shape('circle', { class: 'bar' }, svg);
  drawn(svg);
  bar.className = 'bar on';
  drawn(svg);
  pass(400);
  expect(valueOf(svg, 'opacity')).toBe('0.4');
  bar.className = 'bar';
  expect(valueOf(svg, 'opacity')).toBe('0.4');
  pass(200);
  expect(valueOf(svg, 'opacity')).toBe('0.2');
  pass(200);
  expect(valueOf(svg, 'opacity')).toBe('0');
});

it('moves what its own style and its attributes say, and leaves what no transition names', () => {
  const page = styled('.bar { transition: r 200ms linear, fill .1s linear }', CODE);
  const svg = html('svg', {}, page);
  const bar = shape('circle', { class: 'bar', r: '10', cx: '1', style: 'fill: #000000' }, svg);
  drawn(svg);
  bar.setAttribute('r', '20');
  bar.setAttribute('cx', '9');
  bar.setAttribute('style', 'fill: #ffffff');
  drawn(svg);
  pass(50);
  expect([valueOf(svg, 'r'), valueOf(svg, 'cx'), valueOf(svg, 'fill')]).toEqual(['12.5', '9', '#808080']);
});

it('takes the color along that currentColor is, by the transition of what has it', () => {
  const page = styled('.tab { color: #000000; transition: color 100ms linear } .tab.here { color: #ffffff } svg { stroke: currentColor }', CODE);
  const tab = html('a', { class: 'tab' }, page);
  const svg = html('svg', {}, tab);
  shape('path', { d: 'M0 0' }, svg);
  expect(valueOf(svg, 'stroke', 'svg')).toBe('#000');
  tab.className = 'tab here';
  drawn(svg);
  pass(50);
  expect(valueOf(svg, 'stroke', 'svg')).toBe('#808080');
  pass(60);
  expect(valueOf(svg, 'stroke', 'svg')).toBe('#fff');
});

it('plays the frames of an animation, over and over, and stops as its drawing leaves', () => {
  const css = '@keyframes dash { 0% { stroke-dashoffset: 0 } 50% { stroke-dashoffset: 40 } 100% { stroke-dashoffset: 40; opacity: 0 } } .bar { animation: dash 1s linear infinite }';
  const page = styled(css, CODE);
  const svg = html('svg', {}, page);
  shape('circle', { class: 'bar' }, svg);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('0');
  pass(250);
  expect([valueOf(svg, 'stroke-dashoffset'), valueOf(svg, 'opacity')]).toEqual(['20', '0.75']);
  pass(500);
  expect([valueOf(svg, 'stroke-dashoffset'), valueOf(svg, 'opacity')]).toEqual(['40', '0.25']);
  pass(500);
  expect(valueOf(svg, 'stroke-dashoffset')).toBe('20');
  svg.remove();
  pass(16);
  expect(pass(16)).toBe(0);
  // Put back, it moves again.
  page.append(svg);
  pass(16);
  expect(pass(16)).toBe(1);
});

it('knows the delay, the direction, the fill and the pause of an animation', () => {
  const css = '@keyframes grow { from { r: 0 } to { r: 10 } } .bar { r: 5; animation: grow 100ms linear 100ms 2 alternate backwards } .bar.held { animation-play-state: paused }';
  const page = styled(css, CODE);
  const svg = html('svg', {}, page);
  const bar = shape('circle', { class: 'bar' }, svg);
  expect(valueOf(svg, 'r')).toBe('0');
  pass(130);
  expect(valueOf(svg, 'r')).toBe('3');
  bar.className = 'bar held';
  drawn(svg);
  pass(1000);
  expect(valueOf(svg, 'r')).toBe('3');
  bar.className = 'bar';
  drawn(svg);
  pass(100);
  expect(valueOf(svg, 'r')).toBe('7');
  pass(100);
  expect(valueOf(svg, 'r')).toBe('5');
  expect(pass(16)).toBe(0);
});

it('turns a shape all the way round about its middle', () => {
  const css = '@keyframes spin { to { transform: rotate(360deg) } } .bar { transform-origin: 10px 10px; animation: spin 1s linear infinite }';
  const page = styled(css, CODE);
  const svg = html('svg', { viewBox: '0 0 20 20' }, page);
  shape('path', { class: 'bar', d: 'M0 0' }, svg);
  drawn(svg);
  pass(250);
  expect(valueOf(svg, 'transform')).toBe('matrix(0 1 -1 0 20 0)');
  pass(250);
  expect(valueOf(svg, 'transform')).toBe('matrix(-1 0 0 -1 20 20)');
});

it('is moved from code as an element is', async () => {
  const page = styled('', CODE);
  const svg = html('svg', {}, page);
  const bar = shape('circle', { r: '4' }, svg);
  drawn(svg);
  const animation = bar.animate({ r: [0, 10] }, { duration: 20, fill: 'forwards' });
  pass(10);
  expect(valueOf(svg, 'r')).toBe('5');
  await animation.finished;
  pass(20);
  expect([valueOf(svg, 'r'), animation.playState]).toEqual(['10', 'finished']);
  animation.cancel();
  expect(valueOf(svg, 'r')).toBe('4');
});

it('counts dashes by pathLength, and tells how long an outline is', () => {
  const page = styled('.bar { stroke-dasharray: 1; stroke-dashoffset: .25 }', CODE);
  const svg = html('svg', {}, page);
  const bar = shape('path', { class: 'bar', d: 'M0 0h30v40', pathLength: '1' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><path d="M0 0h30v40" stroke-dasharray="70 70" stroke-dashoffset="17.5"/></svg>');
  expect(bar.getTotalLength()).toBe(70);
  expect(bar.getPointAtLength(40)).toEqual({ x: 30, y: 10 });
  const ring = shape('circle', { cx: '50', cy: '50', r: '40' }, svg);
  expect(ring.getTotalLength()).toBeCloseTo(2 * Math.PI * 40, 0);
});

it('begins the outline of a round shape with dashes where a browser does', () => {
  const page = styled('.bar { stroke-dasharray: 5 }', CODE);
  const svg = html('svg', {}, page);
  shape('circle', { class: 'bar', cx: '50', cy: '50', r: '40' }, svg);
  shape('rect', { x: '1', y: '1', width: '8', height: '8' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><path d="M90 50A40 40 0 0 1 10 50A40 40 0 0 1 90 50Z" stroke-dasharray="5 5"/><rect x="1" y="1" width="8" height="8"/></svg>');
});

it('notes the frames that a drawing needs, and leaves to Lynx what an element has', () => {
  const css = '@keyframes dash { to { stroke-dashoffset: 0 } } @keyframes fade { to { opacity: 0 } } @keyframes other { to { opacity: .5 } } .bar { animation: dash 1s, fade 1s } .btn { animation: other 1s; transition: width 1s }';
  const code = `["button", ["class", "btn"], ${CODE}]`;
  const { lynx, notes } = notesOf(css, code);
  dropOtherSteps(notes, code);
  expect(Object.keys(notes.drawnSteps ?? {})).toEqual(['dash', 'fade']);
  expect(notes.drawn?.map(({ classes }) => classes)).toEqual([['bar']]);
  expect(lynx).not.toContain('dashoffset');
  expect(lynx).toContain('@keyframes other');
});

/** `<canvas>` (`elements/canvas/`): what its context makes of the calls, the pixels of that, and what each platform is told. */
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { inflateSync } from 'node:zlib';
import { calleeOf, callHanded } from '@auwla/runtime';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { lineOf } from '../../elements/canvas/android-lines';
import { colorFrom, colorText } from '../../elements/canvas/colors';
import { CanvasRenderingContext2D, fontFrom, ImageData, type Surface } from '../../elements/canvas/context';
import type { Paint } from '../../elements/canvas/paint';
import { Path2D, written } from '../../elements/canvas/path';
import { pngOf } from '../../elements/canvas/png';
import { Sheet } from '../../elements/canvas/sheet';

interface FakeElement {
  readonly tag: string;
  readonly attributes: Record<string, unknown>;
  styles: string;
}

/** What is called on Android's element, and its answers: none until there are some. */
let asked: { readonly method: string; readonly value: Record<string, unknown> }[] = [];
let answerTo: ((method: string) => object) | undefined;

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

function stubPlatform(platform: 'Android' | 'windows'): void {
  stubGlobal('SystemInfo', { platform });
}

const fakeElement = (tag: string): FakeElement => ({ tag, attributes: {}, styles: '' });

stubGlobal('__MAIN_THREAD__', true);
stubGlobal('__AUWLA_HTML__', true);
stubPlatform('windows');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
await import('../../elements/canvas/canvas');

beforeEach(() => {
  asked = [];
  answerTo = undefined;
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('__AUWLA_HTML__', true);
  stubPlatform('windows');
  stubGlobal('__CreateElement', fakeElement);
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetClasses', () => {});
  stubGlobal('__AddEventListener', () => {});
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => { element.attributes[name] = value; });
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, value: Record<string, unknown>, answer: (result: object) => void) => {
    asked.push({ method, value });
    answer(answerTo === undefined ? { code: 1 } : { code: 0, data: answerTo(method) });
  });
});

afterEach(unstubAllGlobals);

/** A context whose paints are kept, in the pixels of a real sheet. */
function pen(width = 20, height = 20) {
  const paints: Paint[] = [];
  const sheet = new Sheet(width, height);
  const surface = {
    node: undefined, width, height,
    paint(paint: Paint) {
      paints.push(paint);
      sheet.add(paint);
    },
    read: (x: number, y: number, across: number, down: number) => sheet.pixels().read(x, y, across, down),
    measure: () => ({ width: 10, ascent: 8, descent: 2 }),
  } as unknown as Surface;
  const context = new CanvasRenderingContext2D(surface);
  return { context, paints, sheet, at: (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data] };
}

function canvas(width = '40', height = '30') {
  const node = NativeNode.element('canvas', 0);
  node.setAttribute('width', width);
  node.setAttribute('height', height);
  return { node: node as unknown as HTMLCanvasElement, element: (node as unknown as { element: FakeElement }).element };
}

// ---- What the context makes of the calls -----------------------------------------------------------

it('keeps a straight box as one, and anything else as a path', () => {
  const { context, paints } = pen();
  context.fillStyle = '#ef476f';
  context.fillRect(2, 3, 4, 5);
  context.translate(10, 0);
  context.scale(2, 2);
  context.fillRect(0, 0, 1, 1);
  context.rotate(1);
  context.fillRect(0, 0, 1, 1);
  expect(paints.map(({ kind }) => kind)).toEqual(['box', 'box', 'shape']);
  expect(lineOf(paints[0]!)).toBe('b;2;3;4;5;#ef476fff');
  expect(lineOf(paints[1]!)).toBe('b;10;0;2;2;#ef476fff');
});

it('takes no value a browser takes none of, and reads colours back as one does', () => {
  const { context } = pen();
  context.fillStyle = 'rgb(255 0 0 / 50%)';
  expect(context.fillStyle).toBe('rgba(255, 0, 0, 0.5)');
  context.fillStyle = 'no colour';
  context.lineWidth = -2;
  context.globalAlpha = 3;
  context.font = 'nonsense';
  expect([context.fillStyle, context.lineWidth, context.globalAlpha, context.font]).toEqual(['rgba(255, 0, 0, 0.5)', 1, 1, '10px sans-serif']);
  expect(colorText(colorFrom('TEAL')!)).toBe('#008080');
  expect(colorText(colorFrom('hsl(120 100% 25%)')!)).toBe('#008000');
  expect(fontFrom('italic bold 24px/1.2 Georgia, serif')).toEqual({ size: 24, weight: 700, italic: true, families: 'Georgia, serif' });
});

it('has save() and restore() bring everything back but the path', () => {
  const { context, at } = pen();
  context.save();
  context.fillStyle = 'red';
  context.translate(5, 5);
  context.beginPath();
  context.rect(0, 0, 3, 3);
  context.restore();
  context.restore();
  expect(context.fillStyle).toBe('#000000');
  expect(context.getTransform()).toMatchObject({ e: 0, f: 0, isIdentity: true });
  // The path stays where it was drawn.
  context.fill();
  expect(at(6, 6)).toEqual([0, 0, 0, 255]);
  expect(at(1, 1)).toEqual([0, 0, 0, 0]);
});

it('draws an arc as curves, and joins it to what is before', () => {
  const path = new Path2D();
  path.arc(10, 10, 5, 0, Math.PI);
  expect(written(path.steps)).toStartWith('M 15 10');
  const [, ...end] = path.steps.at(-1)!.slice(-3) as number[];
  expect(end.map((value) => Math.round(value))).toEqual([5, 10]);
  expect(() => new Path2D().arc(0, 0, -1, 0, 1)).toThrow();
  expect(written(new Path2D('M1 1h4v4z').steps)).toBe(written(new Path2D('M 1 1 L 5 1 L 5 5 Z').steps));
});

// ---- Its pixels ------------------------------------------------------------------------------------

it('fills, clears, erases and mixes', () => {
  const { context, at } = pen();
  context.fillStyle = 'white';
  context.fillRect(0, 0, 20, 20);
  context.clearRect(0, 0, 5, 5);
  expect([at(2, 2), at(8, 8)]).toEqual([[0, 0, 0, 0], [255, 255, 255, 255]]);
  context.globalAlpha = 0.5;
  context.fillStyle = 'black';
  context.fillRect(8, 8, 4, 4);
  expect(at(9, 9)[0]).toBeCloseTo(128, -1);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'destination-out';
  context.fillRect(15, 15, 5, 5);
  expect(at(17, 17)[3]).toBe(0);
  // Off the canvas there is nothing.
  expect(at(-3, 50)).toEqual([0, 0, 0, 0]);
});

it('keeps to what clip() leaves, and to both of two', () => {
  const { context, at } = pen();
  context.beginPath();
  context.rect(0, 0, 10, 20);
  context.clip();
  context.beginPath();
  context.rect(0, 0, 20, 10);
  context.clip();
  context.fillRect(0, 0, 20, 20);
  expect([at(5, 5), at(15, 5), at(5, 15)].map((pixel) => pixel[3])).toEqual([255, 0, 0]);
});

it('draws a gradient, a line with dashes, and holes by the even-odd rule', () => {
  const { context, at } = pen();
  const across = context.createLinearGradient(0, 0, 20, 0);
  across.addColorStop(0, 'black');
  across.addColorStop(1, 'white');
  context.fillStyle = across;
  context.fillRect(0, 0, 20, 4);
  expect(at(1, 1)[0]!).toBeLessThan(30);
  expect(at(18, 1)[0]!).toBeGreaterThan(220);

  context.setLineDash([4, 4]);
  context.lineWidth = 2;
  context.strokeStyle = 'red';
  context.beginPath();
  context.moveTo(0, 8);
  context.lineTo(20, 8);
  context.stroke();
  expect([at(1, 8)[3], at(6, 8)[3], at(9, 8)[3]]).toEqual([255, 0, 255]);

  context.beginPath();
  context.rect(0, 10, 10, 10);
  context.rect(3, 13, 4, 4);
  context.fill('evenodd');
  expect([at(1, 11)[3], at(5, 15)[3]]).toEqual([255, 0]);
  expect(context.isPointInPath(1, 11, 'evenodd')).toBe(true);
  expect(context.isPointInPath(5, 15, 'evenodd')).toBe(false);
});

it('puts pixels as they are, whatever is there', () => {
  const { context, at } = pen();
  context.fillRect(0, 0, 20, 20);
  const image = context.createImageData(2, 1);
  image.data.set([10, 20, 30, 128, 0, 0, 0, 0]);
  context.putImageData(image, 4, 4);
  expect(at(5, 4)).toEqual([0, 0, 0, 0]);
  expect(at(4, 4)[3]).toBe(128);
  expect(new ImageData(3, 2).data).toHaveLength(24);
});

it('makes a real PNG', () => {
  const pixels = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]);
  const bytes = Buffer.from(pngOf(pixels, 2, 1));
  expect(bytes.subarray(0, 8).toString('latin1')).toBe('\u0089PNG\r\n\u001a\n');
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([2, 1]);
  const start = bytes.indexOf('IDAT');
  const data = inflateSync(bytes.subarray(start + 4, start + 4 + bytes.readUInt32BE(start - 4)));
  expect(data).toHaveLength(9);
});

// ---- What is kept ----------------------------------------------------------------------------------

it('forgets what nobody can see any more', () => {
  const { context, sheet } = pen();
  context.fillStyle = 'red';
  for (let round = 0; round < 50; round++) {
    context.fillRect(1, 1, 2, 2);
  }
  context.arc(10, 10, 3, 0, 7);
  context.fill();
  expect(sheet.all).toHaveLength(2);
  context.fillRect(0, 0, 20, 20);
  expect(sheet.all).toHaveLength(1);
  context.clearRect(0, 0, 20, 20);
  expect(sheet.all).toEqual([]);
});

it('is not looked through for changes, with all that was ever painted', () => {
  // The walk after a call to a package went through every paint behind the context: a phone stood still for seconds.
  const { context, paints } = pen();
  let looked = 0;
  paints.push(new Proxy({} as Paint, { ownKeys: () => { looked++; return []; } }));
  const handTo = (value: object) => callHanded(calleeOf(() => {}, true), [value], [0], false);
  handTo({ paints });
  expect(looked).toBeGreaterThan(0);
  looked = 0;
  handTo(context);
  handTo({ pen: context });
  expect(looked).toBe(0);
});

// ---- On the page -----------------------------------------------------------------------------------

it('is a drawing on the desktop, shown once for all of a handler', () => {
  const { node, element } = canvas();
  expect(element.tag).toBe('svg');
  expect(element.styles).toContain('--auwla-canvas-width: 40px; --auwla-canvas-ratio: 40 / 30;');
  const context = node.getContext('2d')!;
  expect(node.getContext('2d')).toBe(context);
  expect(node.getContext('webgl')).toBeNull();
  context.fillStyle = '#ef476f';
  context.fillRect(1, 2, 3, 4);
  expect(element.attributes.content).toBeUndefined();
  flushPage();
  expect(element.attributes.content).toContain('#ef476f');
  // Its size empties it, as in a browser.
  node.width = 40;
  flushPage();
  expect(element.attributes.content).not.toContain('#ef476f');
});

it('tells Android only what is new, and all of it until the element has answered', () => {
  stubPlatform('Android');
  const { node, element } = canvas();
  expect(element.tag).toBe('auwla-canvas');
  const context = node.getContext('2d')!;
  context.fillRect(0, 0, 1, 1);
  flushPage();
  expect(element.attributes.draw).toBe('1\nz;40;30\nb;0;0;1;1;#000000ff');
  // It was not there yet, so it has only what it was told last: that is all of it again.
  context.fillRect(1, 1, 1, 1);
  flushPage();
  expect(element.attributes.draw).toBe('2\nz;40;30\nb;0;0;1;1;#000000ff\nb;1;1;1;1;#000000ff');
  answerTo = () => ({ pixels: '' });
  context.fillRect(2, 2, 1, 1);
  flushPage();
  // The question took what was new with it.
  expect(asked.at(-1)!.value.draw).toBe('b;2;2;1;1;#000000ff');
  context.fillRect(3, 3, 1, 1);
  flushPage();
  expect(element.attributes.draw).toBe('3\nb;3;3;1;1;#000000ff');
});

it('reads back what was just painted, on Android and without an element there', () => {
  stubPlatform('Android');
  const { node } = canvas();
  const context = node.getContext('2d')!;
  context.fillStyle = '#ff0000';
  context.fillRect(0, 0, 5, 5);
  expect([...context.getImageData(1, 1, 1, 1).data]).toEqual([255, 0, 0, 255]);
  expect(node.toDataURL()).toStartWith('data:image/png;base64,');

  flushPage();
  answerTo = (method) => (method === 'auwlaPicture' ? { address: 'data:image/jpeg;base64,AA==' } : { pixels: Buffer.from([1, 2, 3, 4]).toString('base64') });
  context.fillRect(5, 5, 1, 1);
  expect([...context.getImageData(0, 0, 1, 1).data]).toEqual([1, 2, 3, 4]);
  expect(asked.at(-1)).toMatchObject({ method: 'auwlaPixels', value: { x: 0, y: 0, width: 1, height: 1, draw: 'b;5;5;1;1;#ff0000ff' } });
  expect(node.toDataURL('image/jpeg', 0.5)).toBe('data:image/jpeg;base64,AA==');
});

it('says that there are no words on the desktop, and goes on', () => {
  const said = spyOn(console, 'error').mockImplementation(() => {});
  const { node, element } = canvas();
  const context = node.getContext('2d')!;
  context.fillText('Hi', 1, 1);
  context.fillRect(0, 0, 1, 1);
  flushPage();
  expect(said.mock.calls.join()).toContain('words on the desktop');
  expect(element.attributes.content).toContain('<svg');
  said.mockRestore();
});

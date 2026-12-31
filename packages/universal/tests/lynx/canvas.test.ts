/** `<canvas>` (`elements/canvas/`): what its context makes of the calls, the pixels of that, and what each platform is told. */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { calleeOf, callHanded } from '@auwla/runtime';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { lineOf } from '../../elements/canvas/phone-lines';
import { colorFrom, colorText } from '../../src/shared/colors';
import { CanvasRenderingContext2D, fontFrom, ImageData, type Surface } from '../../elements/canvas/context';
import type { Paint } from '../../elements/canvas/paint';
import { Path2D, written } from '../../elements/canvas/path';
import { jpegOf } from '../../elements/canvas/jpeg';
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

function stubPlatform(platform: 'Android' | 'iOS' | 'windows'): void {
  stubGlobal('SystemInfo', { platform });
}

const fakeElement = (tag: string): FakeElement => ({ tag, attributes: {}, styles: '' });

stubGlobal('__MAIN_THREAD__', true);
stubPlatform('windows');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
const { attachPage } = await import('../../lynx/tree/attached-page');
await import('../../elements/canvas/canvas');

beforeEach(() => {
  asked = [];
  answerTo = undefined;
  stubGlobal('__MAIN_THREAD__', true);
  stubPlatform('windows');
  stubGlobal('__CreateElement', fakeElement);
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__GetElementUniqueID', () => 1);
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetClasses', () => {});
  stubGlobal('__AppendElement', () => {});
  stubGlobal('__RemoveElement', () => {});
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
    paintAfter() {
      throw new Error('nothing here waits.');
    },
    read: (x: number, y: number, across: number, down: number) => sheet.pixels().read(x, y, across, down),
    measure: () => ({ width: 10, ascent: 8, descent: 2 }),
  } as unknown as Surface;
  const context = new CanvasRenderingContext2D(surface);
  /** What the desktop shows of it, without what is around it. */
  const drawing = () => sheet.showing().drawn.svg;
  return { context, paints, sheet, drawing, at: (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data] };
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

it('makes a real JPEG', () => {
  // One colour for the first 16 by 16 pixels, and an edge that ends within a square.
  const [width, height] = [37, 21];
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < width * height; at++) {
    const x = at % width;
    const y = (at - x) / width;
    pixels.set(x < 16 && y < 16 ? [200, 30, 90, 255] : [x * 6, y * 12, x * y % 256, 255], at * 4);
  }
  // Another program read both, and found each colour 0.4 and 7 of 255 away from these on average, as in the files of libjpeg.
  const sums = [1, 0.92].map((quality) => createHash('sha1').update(jpegOf(pixels, width, height, quality)).digest('hex'));
  expect(sums).toEqual(['910271d203ff90c9f993520a873592ba510f3181', '8a40cde0f930f37f978a864a830418069393b3f2']);
});

it('gives the type of file that was asked for', () => {
  const { node } = canvas();
  const context = node.getContext('2d')!;
  context.fillStyle = 'red';
  context.fillRect(0, 0, 10, 10);
  const size = (address: string) => Buffer.from(address.split(',')[1]!, 'base64').length;

  const usual = node.toDataURL('image/jpeg');
  expect(usual).toStartWith('data:image/jpeg;base64,/9j/');
  // A quality that is none is the usual one.
  expect(node.toDataURL('image/jpeg', 7)).toBe(usual);
  expect(size(node.toDataURL('image/jpeg', 0.1))).toBeLessThan(size(node.toDataURL('image/jpeg', 1)));
  // A browser gives a PNG for what it does not know.
  expect(node.toDataURL('image/none')).toStartWith('data:image/png;base64,');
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

/** Squares of 5 on a canvas of 20, from the left and down, each by its colour or empty. */
function squares(context: CanvasRenderingContext2D, colors: string): void {
  [...colors].forEach((name, index) => {
    if (name !== '.') {
      context.fillStyle = { r: '#ff0000', g: '#00ff00', b: '#0000ff' }[name]!;
      context.fillRect((index % 4) * 5, Math.floor(index / 4) * 5, 5, 5);
    }
  });
}

it('writes the squares of a grid as one path for each colour, and neighbours as one box', () => {
  const { context, sheet, drawing, at } = pen();
  squares(context, 'rrg.' + '.rr.');
  expect(drawing()).toContain('<path d="M0 0h10v5h-10zM5 5h10v5h-10z" fill="#ff0000"/><path d="M10 0h5v5h-5z" fill="#00ff00"/>');
  expect(sheet.all).toHaveLength(5);
  expect([at(2, 2), at(12, 2), at(17, 2), at(7, 7)]).toEqual([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 0, 0], [255, 0, 0, 255]]);
  // Another colour in one of them, for the drawing and for the pixels that were read already.
  squares(context, 'b');
  expect(drawing()).toContain('M0 0h5v5h-5z" fill="#0000ff"');
  expect(at(2, 2)).toEqual([0, 0, 255, 255]);
  expect(sheet.all).toHaveLength(5);
});

it('makes the same drawing of the same squares painted all over again', () => {
  const { context, drawing } = pen();
  const paintAll = (colors: string) => {
    context.fillStyle = 'white';
    context.fillRect(0, 0, 20, 20);
    squares(context, colors);
    return drawing();
  };
  const first = paintAll('rrgb' + 'bbrr');
  expect(paintAll('rrgb' + 'bbrr')).toBe(first);
  const other = paintAll('rrgb' + 'bgrr');
  expect(other).toContain('M5 5h5v5h-5z" fill="#00ff00"');
  expect(other).not.toBe(first);
  // One less, and one that is first: the grid is counted from another square.
  expect(paintAll('.rgb' + 'bbrr')).toContain('<path d="M5 0h5v5h-5zM10 5h10v5h-10z" fill="#ff0000"/>');
  expect(paintAll('rrgb' + 'bbrr')).toContain('M0 0h10v5h-10z');
});

it('keeps the order of what lies over something else', () => {
  const { context, drawing, at } = pen();
  squares(context, 'rrrr');
  context.fillStyle = 'blue';
  // Not in a place of the grid, then in one again.
  context.fillRect(3, 0, 5, 5);
  squares(context, '.g');
  expect([at(1, 1), at(4, 1), at(6, 1), at(12, 1)]).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 255, 0, 255], [255, 0, 0, 255]]);
  const shown = drawing();
  expect(shown.indexOf('#0000ff')).toBeGreaterThan(shown.indexOf('#ff0000'));
  expect(shown.lastIndexOf('#00ff00')).toBeGreaterThan(shown.indexOf('#0000ff'));
  // One that is seen through is no square of a grid: what is under it still shows.
  context.fillStyle = 'rgb(0 0 0 / 50%)';
  context.fillRect(10, 0, 5, 5);
  expect(at(12, 1)[0]).toBeWithin(126, 129);
});

it('has squares with room between them, of any size, and only a row or a column of them', () => {
  const gaps = pen(100, 100);
  for (const [x, y] of [[0, 0], [10, 0], [30, 0], [0, 20]] as const) {
    gaps.context.fillRect(x, y, 8, 8);
  }
  expect(gaps.drawing()).toContain('<path d="M0 0h8v8h-8zM10 0h8v8h-8zM30 0h8v8h-8zM0 20h8v8h-8z" fill="#000000"/>');

  // 100 / 7 is no whole number, and neither is where each begins.
  const parts = pen(100, 100);
  for (let index = 0; index < 49; index++) {
    parts.context.fillRect((index % 7) * (100 / 7), Math.floor(index / 7) * (100 / 7), 100 / 7, 100 / 7);
  }
  expect(parts.drawing().match(/M/g)).toHaveLength(7);
  expect(parts.at(50, 50)).toEqual([0, 0, 0, 255]);
});

it('does not grow with squares that are painted for ever, with something else between', () => {
  const { context, sheet } = pen();
  for (let round = 0; round < 300; round++) {
    squares(context, 'rgbr');
    context.fillRect(1, 7, 2, 2);
  }
  sheet.showing();
  expect(sheet.all).toHaveLength(5);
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
  // The same again is no news for Lynx, which would draw all of it anew.
  element.attributes.content = 'untouched';
  context.clearRect(0, 0, 40, 30);
  context.fillRect(1, 2, 3, 4);
  flushPage();
  expect(element.attributes.content).toBe('untouched');
  // Its size empties it, as in a browser.
  node.width = 40;
  flushPage();
  expect(element.attributes.content).not.toContain('#ef476f');
});

it('reads what was painted after words whose letters are not here yet, on the desktop', () => {
  // Nobody answers here, so they never come.
  const { node } = canvas();
  const context = node.getContext('2d')!;
  const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
  context.fillStyle = '#0000ff';
  context.fillRect(0, 0, 10, 10);
  context.fillText('Hello', 0, 20);
  context.fillStyle = '#ff0000';
  context.fillRect(5, 5, 10, 10);
  expect([at(2, 2), at(7, 7), at(12, 12)]).toEqual([[0, 0, 255, 255], [255, 0, 0, 255], [255, 0, 0, 255]]);
  const before = node.toDataURL();
  context.fillText('again', 0, 20);
  context.clearRect(5, 5, 5, 5);
  expect([at(2, 2), at(7, 7), at(12, 12)]).toEqual([[0, 0, 255, 255], [0, 0, 0, 0], [255, 0, 0, 255]]);
  expect(node.toDataURL()).not.toBe(before);
  node.width = 20;
  expect(at(2, 2)).toEqual([0, 0, 0, 0]);
});

/** Android's page, with the element that draws for every canvas on it. */
function androidPage(): void {
  stubPlatform('Android');
  attachPage({ element: fakeElement('page') } as never);
}

it('has an iPhone draw as Android does, with an element of its own', async () => {
  stubPlatform('iOS');
  attachPage({ element: fakeElement('page') } as never);
  answerTo = () => ({});
  const { node, element } = canvas();
  expect(element.tag).toBe('auwla-canvas');
  // Its letters are the phone's own, so nothing waits for them.
  node.getContext('2d')!.fillText('Hi', 1, 2);
  flushPage();
  await Bun.sleep(40);
  const drawn = asked.filter(({ value }) => value.canvas === element.attributes.board).map(({ value }) => String(value.draw));
  expect(drawn.join('\n')).toEndWith(';sans-serif;Hi');
});

it('tells Android only what is new, and all of it until the workshop is open', async () => {
  androidPage();
  const { node, element } = canvas();
  expect(element.tag).toBe('auwla-canvas');
  const name = String(element.attributes.board);
  expect(name).not.toBe('');
  const context = node.getContext('2d')!;
  context.fillRect(0, 0, 1, 1);
  flushPage();
  // Nobody has answered yet, so it is told all of it again as soon as someone does.
  context.fillRect(1, 1, 1, 1);
  answerTo = () => ({});
  asked = [];
  await Bun.sleep(40);
  const draws = () => asked.filter(({ method, value }) => method === 'auwlaDraw' && value.canvas === name).map(({ value }) => value.draw);
  expect(draws()).toEqual(['z;40;30\nb;0;0;1;1;#000000ff\nb;1;1;1;1;#000000ff']);

  context.fillRect(2, 2, 1, 1);
  context.fillRect(3, 3, 1, 1);
  flushPage();
  expect(draws().at(-1)).toBe('b;2;2;1;1;#000000ff\nb;3;3;1;1;#000000ff');
  // Nothing new is no question. And what is under a canvas that was emptied is not drawn first.
  flushPage();
  expect(draws()).toHaveLength(2);
  context.fillRect(4, 4, 1, 1);
  context.clearRect(0, 0, 40, 30);
  flushPage();
  expect(draws().at(-1)).toBe('e');
});

it('reads back what was just painted, on Android and before anything is on the screen', async () => {
  androidPage();
  const { node, element } = canvas();
  const context = node.getContext('2d')!;
  context.fillStyle = '#ff0000';
  context.fillRect(0, 0, 5, 5);
  expect([...context.getImageData(1, 1, 1, 1).data]).toEqual([255, 0, 0, 255]);
  expect(node.toDataURL()).toStartWith('data:image/png;base64,');

  answerTo = (method) => (method === 'auwlaPicture' ? { address: 'data:image/jpeg;base64,AA==' } : { pixels: Buffer.from([1, 2, 3, 4]).toString('base64') });
  flushPage();
  await Bun.sleep(40);
  context.fillRect(5, 5, 1, 1);
  expect([...context.getImageData(0, 0, 1, 1).data]).toEqual([1, 2, 3, 4]);
  expect(asked.at(-1)).toMatchObject({
    method: 'auwlaPixels', value: { canvas: element.attributes.board, x: 0, y: 0, width: 1, height: 1, draw: 'b;5;5;1;1;#ff0000ff' },
  });
  expect(node.toDataURL('image/jpeg', 0.5)).toBe('data:image/jpeg;base64,AA==');
});

it('loses nothing that is painted while Android is asked, and tells nothing twice', async () => {
  androidPage();
  const { node, element } = canvas();
  const context = node.getContext('2d')!;
  const draws = () => asked.filter(({ value }) => value.canvas === element.attributes.board).map(({ value }) => value.draw);
  // Lynx runs what waits for a promise before a call of an element's method returns.
  let meanwhile: (() => void) | undefined = () => context.fillRect(2, 2, 1, 1);
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, value: Record<string, unknown>, answer: (result: object) => void) => {
    asked.push({ method, value });
    answer(answerTo === undefined ? { code: 1 } : { code: 0, data: answerTo(method) });
    const call = meanwhile;
    meanwhile = undefined;
    call?.();
  });
  context.fillRect(1, 1, 1, 1);
  flushPage();
  // Nobody answered, so all of it is told again.
  answerTo = () => ({ pixels: 'AAAAAA==' });
  asked = [];
  await Bun.sleep(40);
  expect(draws()).toEqual(['z;40;30\nb;1;1;1;1;#000000ff\nb;2;2;1;1;#000000ff']);

  asked = [];
  meanwhile = () => {
    context.fillRect(4, 4, 1, 1);
    context.getImageData(0, 0, 1, 1);
    context.fillRect(5, 5, 1, 1);
  };
  context.fillRect(3, 3, 1, 1);
  flushPage();
  flushPage();
  expect(draws()).toEqual(['b;3;3;1;1;#000000ff', 'b;4;4;1;1;#000000ff', 'b;5;5;1;1;#000000ff']);
});

it('tells a canvas its size first, though the app paints while nobody has answered', async () => {
  // An effect of the app's ran within the first question of all, whose picture had no size yet and stayed empty.
  androidPage();
  const { node, element } = canvas();
  const context = node.getContext('2d')!;
  let isFirst = true;
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, value: Record<string, unknown>, answer: (result: object) => void) => {
    asked.push({ method, value });
    const isAnswered = !isFirst;
    if (isFirst) {
      isFirst = false;
      answer({ code: 1 });
      context.fillRect(1, 1, 1, 1);
      context.getImageData(0, 0, 1, 1);
    }
    if (isAnswered) {
      answer({ code: 0, data: { pixels: 'AAAAAA==' } });
    }
  });
  flushPage();
  await Bun.sleep(40);
  const drawn = asked.filter(({ value }) => value.canvas === element.attributes.board).map(({ value }) => value.draw);
  expect(drawn).toEqual(['z;40;30', 'z;40;30\nb;1;1;1;1;#000000ff']);
});

it('has Android keep what is on one canvas, to draw it on another', async () => {
  androidPage();
  answerTo = () => ({});
  const [small, large] = [canvas('10', '10'), canvas()];
  small.node.getContext('2d')!.fillRect(0, 0, 1, 1);
  const context = large.node.getContext('2d')!;
  context.imageSmoothingEnabled = false;
  context.drawImage(small.node, 5, 6, 20, 20);
  context.fillStyle = context.createPattern(small.node, 'repeat-x')!;
  context.fillRect(0, 0, 40, 10);
  flushPage();
  const kept = asked.filter(({ method }) => method === 'auwlaKeep');
  // The same picture for both, as nothing was painted between them. It was told what is new on that canvas first.
  expect(kept).toHaveLength(1);
  expect(kept[0]!.value).toMatchObject({ canvas: small.element.attributes.board, draw: 'z;10;10\nb;0;0;1;1;#000000ff' });
  const id = String(kept[0]!.value.id);
  const drawn = String(asked.find(({ method, value }) => method === 'auwlaDraw' && value.canvas === large.element.attributes.board)!.value.draw);
  expect(drawn).toContain(`;0;${id};0;0;10;10;5;6;20;20`);
  expect(drawn).toContain(`pattern,${id},1,0,0,1,0,0,1,0,0`);
});

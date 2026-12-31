/**
 * What a `<canvas>` draws beside plain shapes (`elements/canvas/`): pictures, patterns, words, shadows and mixes. Mostly as
 * the desktop does it, whose Lynx has a word for few of them.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { imageText, svgOf } from '../../elements/canvas/as-svg';
import { ImageData, type CanvasRenderingContext2D } from '../../elements/canvas/context';
import type { Canvas } from '../../elements/canvas/canvas';
import { ImageBitmap } from '../../elements/canvas/pictures';
import { Sheet } from '../../elements/canvas/sheet';
import { documentFonts } from '../../elements/canvas/words';
import { connectHostCalls, type HostAnswer, type HostCall } from '../../lynx/host/host-calls';

interface FakeElement {
  readonly tag: string;
  readonly attributes: Record<string, unknown>;
}

/** What the page asked of its host, and what this one answers. */
let calls: HostCall[] = [];
let answerOf: (call: HostCall) => unknown;
let receive: (answer: HostAnswer) => void = () => {};

/** What Lynx was asked to draw where nobody sees it, and every element that has a name for it. */
let shots: FakeElement[] = [];
let named = new Map<string, FakeElement>();

const fakeElement = (tag: string): FakeElement => ({ tag, attributes: {} });

function stubPage(): void {
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('SystemInfo', { platform: 'windows', pixelRatio: 1.5 });
  stubGlobal('__CreateElement', fakeElement);
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__CreateImage', () => fakeElement('image'));
  stubGlobal('__GetElementUniqueID', () => 1);
  for (const name of ['__SetInlineStyles', '__SetClasses', '__AppendElement', '__RemoveElement', '__AddEventListener', '__FlushElementTree']) {
    stubGlobal(name, () => {});
  }
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => { element.attributes[name] = value; });
  stubGlobal('__SetID', (element: FakeElement, name: string) => { named.set(name, element); });
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, _value: object, answer: (result: object) => void) => {
    if (method === 'takeScreenshot') {
      // Lynx answers it from another thread, which then runs the page's code beside the page's own (`shots.ts`).
      throw new Error('the page itself must not ask for a picture.');
    }
    answer({ code: 1 });
  });
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));
stubPage();
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
const { attachPage } = await import('../../lynx/tree/attached-page');
const { installPictures } = await import('../../apis/pictures/page');
await import('../../elements/canvas/canvas');
connectHostCalls({
  send(call) {
    calls.push(call);
    void Promise.resolve().then(() => answerOf(call)).then(
      (value) => receive({ id: call.id, value }),
      (error: Error) => receive({ id: call.id, error: { name: error.name, message: error.message } }),
    );
  },
  onAnswer(to) { receive = to; },
  onEvent() {},
});
installPictures();

beforeEach(() => {
  calls = [];
  shots = [];
  named = new Map();
  answerOf = hostAnswer;
  stubPage();
  attachPage({ element: fakeElement('page'), pageId: 0 } as never);
});

afterEach(unstubAllGlobals);

/** A picture of 2 by 1 pixels, red and blue, for each file, and a font whose letters are all boxes, half as wide as they are high. */
function hostAnswer({ api, method, value }: HostCall): unknown {
  if (api === 'letters') {
    const { text } = value as { readonly text: string };
    const letters = Object.fromEntries([...`ABC ${text}`].map((letter) => [letter, [50, letter === ' ' ? '' : 'M 0 0 L 50 0 L 50 80 L 0 80 Z']]));
    return { units: 100, ascent: 90, descent: 20, bold: false, slanted: false, letters };
  }
  if (api === 'shots') {
    shots.push(named.get((value as { readonly name: string }).name)!);
    return `data:shot,${shots.length}`;
  }
  if (method === 'load') {
    if (String((value as { readonly address: string }).address).includes('missing')) {
      throw new Error('the server answered 404.');
    }
    return { width: 2, height: 1, address: 'file:///1.png', pixels: { width: 2, height: 1, base64: Buffer.from([255, 0, 0, 255, 0, 0, 255, 255]).toString('base64') } };
  }
  if (method === 'encode') {
    return 'data:image/png;base64,AAAA';
  }
  return { width: 0, height: 0, base64: '' };
}

/** Until the host has answered and what waited for that was painted. */
const answered = () => Bun.sleep(5);

function canvas(width = 20, height = 20) {
  const node = NativeNode.element('canvas', 0);
  node.setAttribute('width', String(width));
  node.setAttribute('height', String(height));
  const pen = node.canvas!.getContext('2d')!;
  const { element } = node as unknown as { readonly element: FakeElement };
  return {
    node, pen, canvas: node.canvas as Canvas,
    at: (x: number, y: number) => [...pen.getImageData(x, y, 1, 1).data],
    /** What Lynx is given of it. */
    shown() {
      flushPage();
      return String(element.attributes.content);
    },
  };
}

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const NOTHING = [0, 0, 0, 0];

/** One of 4 by 2: its left half red, its right half blue. */
function redAndBlue() {
  const small = canvas(4, 2);
  small.pen.fillStyle = 'red';
  small.pen.fillRect(0, 0, 2, 2);
  small.pen.fillStyle = 'blue';
  small.pen.fillRect(2, 0, 2, 2);
  return small;
}

const count = (text: string, part: string) => text.split(part).length - 1;

// ---- Pictures --------------------------------------------------------------------------------------

it('draws another canvas, a part of it, and what was on it then', () => {
  const small = redAndBlue();
  const { pen, at, shown } = canvas();
  pen.imageSmoothingEnabled = false;
  pen.drawImage(small.node, 0, 0);
  pen.drawImage(small.node, 0, 5, 8, 4);
  // The blue half of it, larger.
  pen.drawImage(small.node, 2, 0, 2, 2, 10, 10, 10, 10);
  small.pen.fillStyle = 'lime';
  small.pen.fillRect(0, 0, 4, 2);
  expect([at(1, 1), at(3, 1), at(5, 1)]).toEqual([RED, BLUE, NOTHING]);
  expect([at(3, 6), at(5, 8), at(8, 6)]).toEqual([RED, BLUE, NOTHING]);
  expect([at(10, 10), at(19, 19), at(9, 12)]).toEqual([BLUE, BLUE, NOTHING]);
  // It is in the drawing once, however often it is drawn.
  const drawing = shown();
  expect([count(drawing, '<g id="'), count(drawing, '<use ')]).toEqual([1, 3]);
  expect(drawing).not.toContain('#00ff00');
});

it('takes the arguments of drawImage as a browser does', () => {
  const small = redAndBlue();
  const { pen, at } = canvas();
  // Backwards is the same part and the same place.
  pen.imageSmoothingEnabled = false;
  pen.drawImage(small.node, 4, 2, -4, -2, 8, 4, -8, -4);
  expect([at(1, 1), at(6, 1)]).toEqual([RED, BLUE]);
  pen.drawImage(small.node, 0, 0, 0, 0);
  pen.drawImage(small.node, NaN, 0);
  expect(() => pen.drawImage(canvas(0, 5).node, 0, 0)).toThrow('without a width');
  expect(() => pen.drawImage({} as never, 0, 0)).toThrow('none of them');
  expect(() => pen.drawImage(NativeNode.element('video', 0), 0, 0)).toThrow('<video>');
  // An <img> without a picture draws nothing.
  pen.drawImage(NativeNode.element('img', 0), 0, 0);
});

it('draws an Image when its file is there, and what is painted after it over it', async () => {
  const photo = new Image();
  photo.src = 'https://example.com/a.png';
  const { pen, at, shown } = canvas();
  pen.imageSmoothingEnabled = false;
  pen.drawImage(photo as never, 0, 0, 20, 20);
  pen.fillStyle = 'lime';
  pen.fillRect(0, 0, 5, 5);
  // As in a browser, where a picture without its file draws nothing.
  expect([at(2, 2), at(8, 8)]).toEqual([[0, 255, 0, 255], NOTHING]);
  await answered();
  expect([at(2, 2), at(8, 8), at(12, 2)]).toEqual([[0, 255, 0, 255], RED, BLUE]);
  // Its pixels are squares here, which is another picture, and that has to be a file first.
  shown();
  await answered();
  expect(shown()).toContain('#00ff00');
});

it('tells code when an Image has loaded, and how large it is', async () => {
  const photo = new Image();
  const told: string[] = [];
  photo.onload = () => told.push(`load ${photo.naturalWidth}×${photo.naturalHeight} ${photo.width}`);
  photo.onerror = () => told.push('error');
  expect([photo.complete, photo.naturalWidth]).toEqual([true, 0]);
  photo.src = 'https://example.com/b.png';
  expect(photo.complete).toBe(false);
  await photo.decode();
  await answered();
  photo.src = 'https://example.com/missing.png';
  await expect(photo.decode()).rejects.toThrow('404');
  await answered();
  expect(told).toEqual(['load 2×1 2', 'error']);
  // The same file once more is not fetched again, and one that failed is.
  const addresses = () => calls.filter(({ method }) => method === 'load').length;
  const before = addresses();
  await Object.assign(new Image(), { src: 'https://example.com/b.png' }).decode();
  expect(addresses()).toBe(before);
  await Object.assign(new Image(), { src: 'https://example.com/missing.png' }).decode().catch(() => {});
  expect(addresses()).toBe(before + 1);
});

it('makes an ImageBitmap of a canvas, of pixels, and of a part turned over', async () => {
  const small = redAndBlue();
  const { pen, at } = canvas();
  pen.imageSmoothingEnabled = false;
  const whole = await createImageBitmap(small.node as never);
  small.pen.clearRect(0, 0, 4, 2);
  pen.drawImage(whole as never, 0, 0);
  const part = await createImageBitmap(whole, 1, 0, 2, 2);
  pen.drawImage(part as never, 0, 5);
  expect([whole.width, whole.height, part.width, part.height]).toEqual([4, 2, 2, 2]);
  expect([at(0, 0), at(3, 0), at(0, 5), at(1, 5)]).toEqual([RED, BLUE, RED, BLUE]);

  const pixels = new ImageData(1, 2);
  pixels.data.set([...RED, ...BLUE]);
  const turned = await createImageBitmap(pixels as never, { imageOrientation: 'flipY' });
  pen.drawImage(turned as never, 10, 10);
  expect([at(10, 10), at(10, 11)]).toEqual([BLUE, RED]);
  whole.close();
  expect(() => pen.drawImage(whole as never, 0, 0)).toThrow('closed');
  expect(whole).toBeInstanceOf(ImageBitmap);
});

it('writes a file in its own size, and moves it with a transform', () => {
  // Lynx makes an <image> of another size smaller or larger twice.
  expect(imageText('a.png', 100, 50)).toBe('<image href="a.png" width="100" height="50"/>');
  expect(imageText('a.png', 100, 50, 50, 25)).toBe('<image href="a.png" width="100" height="50" transform="matrix(0.5 0 0 0.5 0 0)"/>');
});

it('makes pixels that are larger into squares, and only then', () => {
  const dots = new ImageData(2, 1);
  dots.data.set([...RED, ...BLUE]);
  const small = canvas(2, 1);
  small.pen.putImageData(dots, 0, 0);
  const { pen, at } = canvas();
  pen.imageSmoothingEnabled = false;
  pen.drawImage(small.node, 0, 0, 20, 10);
  expect([at(9, 5), at(10, 5)]).toEqual([RED, BLUE]);
  pen.imageSmoothingEnabled = true;
  pen.drawImage(small.node, 0, 10, 20, 10);
  // Halfway from one to the other.
  expect(at(9, 15)[2]).toBeWithin(90, 165);
});

// ---- Patterns, gradients and shadows ---------------------------------------------------------------

it('lays a pattern over and over, from where the canvas begins', () => {
  const small = redAndBlue();
  const { pen, at, shown } = canvas();
  pen.imageSmoothingEnabled = false;
  pen.fillStyle = pen.createPattern(small.node, 'repeat')!;
  pen.fillRect(5, 0, 15, 8);
  expect([at(4, 0), at(5, 0), at(6, 0), at(8, 0), at(5, 7)]).toEqual([NOTHING, RED, BLUE, RED, RED]);
  pen.fillStyle = pen.createPattern(small.node, 'repeat-x')!;
  pen.fillRect(0, 0, 4, 20);
  expect([at(0, 1), at(0, 10)]).toEqual([RED, NOTHING]);
  const moved = pen.createPattern(small.node, null)!;
  moved.setTransform({ e: 2, f: 0 } as never);
  pen.fillStyle = moved;
  pen.fillRect(0, 10, 4, 4);
  expect([at(0, 11), at(2, 11)]).toEqual([BLUE, RED]);
  expect(() => pen.createPattern(small.node, 'around')).toThrow('repeat-x');
  expect(shown()).toContain('<use ');
});

it('makes larger tiles of a pattern that has very many', () => {
  const dot = canvas(1, 1);
  dot.pen.fillRect(0, 0, 1, 1);
  const { pen, at, shown } = canvas(1000, 1000);
  pen.fillStyle = pen.createPattern(dot.node, 'repeat')!;
  pen.fillRect(0, 0, 1000, 1000);
  expect(count(shown(), '<use ')).toBeLessThan(1000);
  expect(at(999, 999)).toEqual([0, 0, 0, 255]);
});

it('has the colours of a conic gradient go round their point', () => {
  const { pen, at, shown } = canvas();
  const around = pen.createConicGradient(0, 10, 10);
  around.addColorStop(0, 'red');
  around.addColorStop(0.5, 'red');
  around.addColorStop(0.5, 'blue');
  around.addColorStop(1, 'blue');
  pen.fillStyle = around;
  pen.fillRect(0, 0, 20, 20);
  // From the right, by way of below.
  expect([at(10, 18), at(10, 2)]).toEqual([RED, BLUE]);
  expect(shown()).toContain('#ff0000');

  // Those between two others are written in whole numbers, or Lynx paints grey.
  const mixed = pen.createConicGradient(0.5, 10, 10);
  mixed.addColorStop(0, 'red');
  mixed.addColorStop(0.33, 'yellow');
  mixed.addColorStop(1, 'blue');
  pen.fillStyle = mixed;
  pen.fillRect(0, 0, 20, 20);
  const colors = [...shown().matchAll(/(?:fill|stroke|stop-color)="(#[^"]*)"/g)].map(([, color]) => color!);
  expect(new Set(colors).size).toBeGreaterThan(100);
  expect(colors.filter((color) => !/^#[0-9a-f]{6}$/.test(color))).toEqual([]);
});

it('cuts a picture made from a canvas at its edges, which an <svg> would show beyond them', () => {
  const { node: small, pen: ink } = canvas(4, 4);
  ink.fillStyle = 'red';
  ink.fillRect(1, 1, 2, 2);
  const inside = canvas();
  inside.pen.drawImage(small, 2, 2);
  expect(inside.shown()).not.toContain('<clipPath');

  ink.beginPath();
  ink.moveTo(2, 2);
  ink.lineTo(9, 2);
  ink.stroke();
  const beyond = canvas();
  beyond.pen.drawImage(small, 2, 2);
  expect(beyond.shown()).toMatch(/<clipPath id="(\w+-\d+-all)"><path d="M0 0H4V4H0Z"\/><\/clipPath><g clip-path="url\(#\1\)">/);
  expect(beyond.at(8, 4)).toEqual(NOTHING);
});

it('casts a shadow of anything, soft or not, that the transform does not turn', () => {
  const { pen, at, shown } = canvas();
  pen.shadowColor = 'blue';
  pen.shadowOffsetX = 10;
  pen.fillStyle = 'red';
  pen.rotate(Math.PI / 2);
  pen.fillRect(0, -5, 5, 5);
  expect([at(2, 2), at(12, 2), at(2, 12)]).toEqual([RED, BLUE, NOTHING]);
  expect(shown()).not.toContain('feGaussianBlur');

  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.shadowBlur = 4;
  pen.shadowOffsetX = 0;
  pen.fillRect(8, 12, 4, 4);
  expect(at(7, 14)[3]).toBeWithin(20, 235);
  expect(shown()).toContain('<feGaussianBlur in="s" stdDeviation="2"/>');
  // A canvas's shadow is that of all that is on it.
  const small = redAndBlue();
  pen.clearRect(0, 0, 20, 20);
  pen.shadowBlur = 0;
  pen.shadowOffsetY = 10;
  pen.shadowColor = 'rgb(0 0 255 / 50%)';
  pen.drawImage(small.node, 0, 0);
  expect(at(1, 11)).toEqual([0, 0, 255, 128]);
});

// ---- What an `<svg>` has another word for ----------------------------------------------------------

it('erases with a mask over all there is so far, and nothing of what comes later', () => {
  const { pen, at, shown } = canvas();
  pen.fillStyle = 'red';
  pen.fillRect(0, 0, 10, 10);
  pen.globalCompositeOperation = 'destination-out';
  pen.beginPath();
  pen.moveTo(0, 5);
  pen.lineTo(20, 5);
  pen.lineWidth = 4;
  pen.stroke();
  pen.globalCompositeOperation = 'source-over';
  pen.fillRect(8, 0, 2, 10);
  expect([at(2, 5), at(2, 1), at(9, 5)]).toEqual([NOTHING, RED, RED]);
  const drawing = shown();
  expect(count(drawing, 'mask="url(#h')).toBe(1);
  expect(drawing.indexOf('<rect x="8"')).toBeGreaterThan(drawing.lastIndexOf('</g>'));
  // Lynx would give the mask to all that is under it, each time in a layer as large as the canvas: 13 GB for 500 lines.
  expect(drawing).toContain('<g mask="url(#h1)"><g><g mask="none"><rect ');
});

it('keeps a clip to the group that has it, also where a group in it is moved', () => {
  const small = redAndBlue();
  const { pen, shown } = canvas();
  pen.beginPath();
  pen.rect(0, 0, 10, 10);
  pen.rect(2, 2, 4, 4);
  pen.clip('evenodd');
  pen.translate(3, 3);
  pen.drawImage(small.node, 1, 1);
  const drawing = shown();
  // Lynx gives it to each thing in it, in the coordinates of that one, unless what is around them says that they have none.
  expect(drawing).toMatch(/<g mask="url\(#c\d+\)"><g mask="url\(#aw-innermost\)"\/><g mask="none">.*<use [^>]*transform/);
  expect(drawing).toContain('fill-rule="evenodd"');
});

it('erases over what has a mask itself, and within an even-odd clip', () => {
  const { pen, at, shown } = canvas();
  const ring = () => {
    pen.beginPath();
    pen.rect(0, 0, 12, 12);
    pen.rect(4, 4, 4, 4);
  };
  pen.save();
  ring();
  pen.clip('evenodd');
  pen.fillStyle = 'red';
  pen.fillRect(0, 0, 20, 20);
  pen.restore();
  pen.globalCompositeOperation = 'destination-out';
  pen.fillRect(0, 0, 2, 20);
  expect([at(1, 1), at(3, 3), at(6, 6), at(15, 15)]).toEqual([NOTHING, RED, NOTHING, NOTHING]);
  // Lynx looks at how opaque a mask's shapes are where another is under it, and black ones would hide nothing.
  const drawing = shown();
  expect(count(drawing, '<filter id="h1-bright"')).toBe(1);
  expect(drawing).toContain('<g mask="url(#h1)"><g mask="url(#aw-innermost)"/><g mask="none">');
  expect(calls.filter(({ method }) => method === 'encode')).toEqual([]);

  // And it has nothing to do with a mask that has one in its own shapes, so this becomes pixels, where it is.
  ring();
  pen.clip('evenodd');
  pen.fillRect(0, 9, 20, 20);
  expect([at(3, 3), at(3, 10), at(15, 15)]).toEqual([RED, NOTHING, NOTHING]);
  expect(count(shown(), 'mask="url(#h')).toBeLessThan(3);
});

it('makes pixels of a mix that an <svg> cannot say, and shows them once they are a file', async () => {
  const { pen, at, shown } = canvas();
  pen.fillStyle = 'rgb(200 100 50)';
  pen.fillRect(0, 0, 20, 20);
  const before = shown();
  pen.globalCompositeOperation = 'multiply';
  pen.fillStyle = 'rgb(128 128 128)';
  pen.fillRect(0, 0, 10, 10);
  expect(at(5, 5)).toEqual([100, 50, 25, 255]);
  // What was there stays until then.
  expect(shown()).toBe(before);
  await answered();
  // Only the box that was painted and one pixel around it, and no hole for it, as nothing shines through.
  const drawing = shown();
  expect(drawing).toContain('<image href="data:image/png;base64,AAAA" width="11" height="11"/>');
  expect(drawing).toContain('<rect x="0" y="0" width="20" height="20" fill="#c86432"/>');
  expect(drawing).not.toContain('<mask ');
  expect(calls.find(({ method }) => method === 'encode')).toMatchObject({ api: 'pictures', value: { width: 11, height: 11 } });
});

it('makes pixels of all there is where a mix changes more than what is painted, or was painted over', async () => {
  const sizes = () => calls.filter(({ method }) => method === 'encode').map(({ value }) => (value as { width: number }).width);
  const { pen, at, shown } = canvas();
  pen.fillStyle = 'rgb(200 100 50)';
  pen.fillRect(0, 0, 20, 20);
  pen.globalCompositeOperation = 'multiply';
  pen.fillStyle = 'rgb(128 128 128)';
  pen.fillRect(0, 0, 4, 4);
  pen.globalCompositeOperation = 'source-over';
  pen.fillStyle = 'red';
  pen.fillRect(2, 0, 4, 4);
  // An app that reads has all of it painted, also what came over the mix.
  expect([at(1, 1), at(3, 1)]).toEqual([[100, 50, 25, 255], RED]);
  shown();
  await answered();
  expect(sizes()).toEqual([20]);

  // What is not under it goes away, so it may change all of the canvas.
  pen.globalCompositeOperation = 'source-in';
  pen.fillRect(0, 0, 4, 4);
  shown();
  await answered();
  expect(sizes()).toEqual([20, 20]);
  expect(at(10, 10)).toEqual(NOTHING);
});

it('gives a file of what is on it, with what still waited then', async () => {
  const { node, pen } = canvas();
  const photo = Object.assign(new Image(), { src: 'https://example.com/c.png' });
  pen.drawImage(photo as never, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => { (node as unknown as HTMLCanvasElement).toBlob(resolve, 'image/png'); });
  expect(blob?.type).toBe('image/png');
  expect(calls.map(({ method }) => method)).toEqual(['load', 'take', 'encode']);
  // Lynx drew it, in one pixel for each of the canvas's.
  expect(String(shots.at(-1)!.attributes.content)).toContain('file:///1.png');
});

// ---- Much of it ------------------------------------------------------------------------------------

/** A line in a place of its own, which no other covers. */
function line(pen: CanvasRenderingContext2D, index: number): void {
  pen.beginPath();
  pen.moveTo(index % 40, 0);
  pen.lineTo((index * 7) % 40, 30);
  pen.stroke();
}

it('makes one picture of thousands of lines, as sharp as the screen is, and goes on over it', async () => {
  const { node, pen, shown } = canvas(40, 30);
  for (let index = 0; index < 3100; index++) {
    line(pen, index);
  }
  // Shown at once as it is, and as the picture when there is one.
  expect(count(shown(), '<path ')).toBeGreaterThan(3000);
  await Bun.sleep(30);
  line(pen, 1);
  const drawing = shown();
  expect(drawing).toContain('<image href="data:shot,1" width="60" height="45" transform="matrix(0.666667 0 0 0.666667 0 0)"/>');
  expect(count(drawing, '<path ')).toBe(1);
  expect(node.canvas!.width).toBe(40);
});

it('makes one picture of some hundred lines that stay, but not of those that an app paints anew each time', async () => {
  const { pen, shown } = canvas(40, 30);
  const lines = (many: number) => {
    for (let index = 0; index < many; index++) {
      line(pen, index);
    }
  };
  // An app that moves things has as many each time, and none of them are those from before.
  for (let round = 0; round < 3; round++) {
    pen.clearRect(0, 0, 40, 30);
    lines(500);
    expect(count(shown(), '<path ')).toBe(500);
  }
  // One that goes on painting has them all again.
  line(pen, 1);
  shown();
  await Bun.sleep(30);
  line(pen, 2);
  expect(count(shown(), '<path ')).toBeLessThan(5);
});

it('draws itself on itself for ever, without all those before in it', () => {
  const { node, pen, at, shown } = canvas(40, 4);
  const lengths: number[] = [];
  for (let round = 0; round < 120; round++) {
    // A drawing that runs to the side, as a chart of what comes in.
    pen.globalCompositeOperation = 'copy';
    pen.drawImage(node, -1, 0);
    pen.globalCompositeOperation = 'source-over';
    pen.fillStyle = round % 2 === 0 ? 'red' : 'blue';
    pen.fillRect(39, 0, 1, 4);
    lengths.push(shown().length);
  }
  expect([at(39, 1), at(38, 1), at(0, 1)]).toEqual([BLUE, RED, RED]);
  expect(Math.max(...lengths)).toBeLessThan(60_000);
});

it('keeps what an app erases and paints by turns from becoming ever more layers', async () => {
  const sheet = new Sheet(10, 10);
  const look = { matrix: [1, 0, 0, 1, 0, 0], style: [0, 0, 0, 1], alpha: 1, clips: [], rule: 'nonzero' } as const;
  for (let round = 0; round < 100; round++) {
    const steps = [['M', round % 9, 0], ['L', 9, 9], ['L', 0, 9], ['Z']] as const;
    sheet.add({ kind: 'shape', steps, mix: 'source-over', ...look });
    sheet.add({ kind: 'shape', steps, mix: 'destination-out', ...look });
    expect(count(svgOf(10, 10, sheet.showing().drawn), 'mask="url(#h')).toBeLessThan(40);
    // What came before is one picture by the next frame.
    await Bun.sleep(1);
  }
  await answered();
  expect(count(svgOf(10, 10, sheet.showing().drawn), 'mask="url(#h')).toBeLessThan(15);
});

// ---- Words -----------------------------------------------------------------------------------------

it('draws words as the outlines of their letters, in the order they were painted', async () => {
  const { pen, at, shown } = canvas();
  pen.font = '10px Test';
  pen.fillStyle = 'red';
  pen.fillText('A B', 0, 10);
  pen.fillStyle = 'blue';
  pen.fillRect(0, 0, 2, 20);
  expect(at(3, 5)).toEqual(NOTHING);
  await answered();
  // Each letter is 5 wide and 8 high, on the line at 10.
  expect([at(1, 5), at(3, 5), at(7, 5), at(12, 5), at(3, 1), at(3, 11)]).toEqual([BLUE, RED, NOTHING, RED, NOTHING, NOTHING]);
  expect(shown()).toContain('fill="#ff0000"');
  expect(calls.filter(({ api }) => api === 'letters')).toHaveLength(1);
  // The letters are here now, so the next words are painted at once.
  pen.fillText('C', 0, 20);
  expect(at(3, 15)).toEqual(BLUE);
});

it('measures words exactly once their font is here, and stands them as it is told', async () => {
  const { pen, at } = canvas(40, 40);
  // The page's `document.fonts`.
  const fonts = documentFonts(() => false);
  expect(fonts.check('20px Other')).toBe(false);
  await fonts.load('20px Other');
  expect(fonts.check('20px Other')).toBe(true);
  await expect(fonts.load('nonsense')).rejects.toThrow('is no font');
  pen.font = '20px Other';
  expect(pen.measureText('ABC').width).toBe(30);
  pen.fillStyle = 'red';
  pen.textAlign = 'right';
  pen.textBaseline = 'top';
  pen.fillText('AB', 40, 0);
  // 90 of 100 parts of its size above the line.
  expect([at(19, 10), at(21, 10), at(21, 1), at(21, 17)]).toEqual([NOTHING, RED, NOTHING, RED]);
  // Squeezed into half of its width.
  pen.textAlign = 'left';
  pen.fillText('AB', 0, 20, 10);
  expect([at(8, 30), at(11, 30)]).toEqual([RED, NOTHING]);
});

it('goes on without the words when the host has no font, and says so', async () => {
  const say = mock(() => {});
  const { error } = console;
  console.error = say;
  try {
    answerOf = () => { throw new Error('this PC has no font that can be read.'); };
    const { pen, at } = canvas();
    pen.font = '10px Nowhere';
    pen.fillText('A', 0, 10);
    pen.fillRect(10, 10, 5, 5);
    await answered();
    expect(at(12, 12)).toEqual([0, 0, 0, 255]);
    expect(say).toHaveBeenCalledTimes(1);
  } finally {
    console.error = error;
  }
});

it('knows the points on a line', () => {
  const { pen } = canvas();
  pen.lineWidth = 4;
  pen.beginPath();
  pen.moveTo(2, 10);
  pen.lineTo(18, 10);
  expect([pen.isPointInStroke(10, 11), pen.isPointInStroke(10, 13), pen.isPointInStroke(1, 10)]).toEqual([true, false, false]);
  pen.lineCap = 'square';
  expect(pen.isPointInStroke(1, 10)).toBe(true);
});

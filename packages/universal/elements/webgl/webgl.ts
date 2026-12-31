/**
 * WebGL on a native page: `canvas.getContext('webgl2')`, and `'webgl'`, for an app's own drawing and for libraries such as
 * three.js.
 *
 *     webgl.ts        which device there is, and a canvas's context on it
 *     context.ts      what both versions have, context-2.ts the rest, uploads.ts the pictures for textures
 *     commands.ts     what is written down for the device
 *     device.ts       what a platform brings
 *
 * The build brings this to an app whose code names one of the two (`BROWSER_PARTS` in `src/build/native-build.ts`).
 *
 * **To have it on another platform**, write a player there that reads the commands and calls OpenGL ES 3, and name its way
 * from the page in `deviceHere`. Nothing else on this side changes.
 */
import { isAndroid } from '../../lynx/platform';
import { onPage } from '../../lynx/tree/attached-page';
import { defineMissing } from '../../lynx/web-platform/define';
import { holdFramesWhile } from '../../lynx/web-platform/frames';
import type { Place } from '../canvas/board';
import { addContext, type Canvas, type OtherDrawing } from '../canvas/canvas';
import { Commands } from './commands';
import type { Beginning, ContextAttributes, WebGLContext } from './context';
import { WebGL2RenderingContext, WebGLRenderingContext } from './context-2';
import type { Device } from './device';
import { ElementDevice } from './element-device';
import * as objects from './objects';

/** The way to this device's graphics chip, or undefined where there is none: `getContext` gives null there, as an old browser. */
function deviceHere(): Device | undefined {
  // An iPhone's is the same element, once the app there has it (`ios/compared.ts`). A desktop's Lynx takes no element of ours.
  return isAndroid() ? new ElementDevice() : undefined;
}

/** The contexts there can be at once, as in a browser: each has a screen of memory, and more. The oldest one goes then. */
const MOST_CONTEXTS = 16;
/** Those there are, the oldest first. Held weakly where the engine can, so that one of a page that is gone goes by itself. */
let living: { readonly gl: () => WebGLContext | undefined; readonly name: string }[] = [];

function attributesFrom(given: unknown): ContextAttributes {
  const { alpha, antialias, depth, desynchronized, failIfMajorPerformanceCaveat, powerPreference, premultipliedAlpha, preserveDrawingBuffer, stencil } = (given ?? {}) as Partial<ContextAttributes>;
  return {
    alpha: alpha ?? true, antialias: antialias ?? true, depth: depth ?? true, desynchronized: desynchronized ?? false,
    failIfMajorPerformanceCaveat: failIfMajorPerformanceCaveat ?? false, powerPreference: powerPreference ?? 'default',
    premultipliedAlpha: premultipliedAlpha ?? true, preserveDrawingBuffer: preserveDrawingBuffer ?? false, stencil: stencil ?? false, xrCompatible: false,
  };
}

/** Take a context back that nobody has any more, or the oldest when there are too many. */
function makeRoom(device: Device): void {
  const nothing = new Commands(() => {});
  living = living.filter(({ gl, name }) => {
    const isThere = gl() !== undefined;
    if (!isThere) {
      device.ask(name, nothing.take(), { ask: 'lose' });
    }
    return isThere && !gl()!.isContextLost();
  });
  if (living.length >= MOST_CONTEXTS) {
    console.warn(`auwla: there are ${MOST_CONTEXTS} WebGL contexts already, so the oldest is lost.`);
    living.shift()!.gl()?.lose();
  }
}

function begin(device: Device, Kind: typeof WebGLRenderingContext | typeof WebGL2RenderingContext, canvas: Canvas, { name, stored }: Place, given: unknown): OtherDrawing | null {
  makeRoom(device);
  const attributes = attributesFrom(given);
  const { alpha, antialias, depth, stencil, premultipliedAlpha, preserveDrawingBuffer } = attributes;
  const said = device.ask(name, new Commands(() => {}).take(), {
    ask: 'begin',
    numbers: [canvas.width, canvas.height, alpha, antialias, depth, stencil, premultipliedAlpha, preserveDrawingBuffer].map(Number),
  });
  const beginning = said?.json === undefined ? undefined : JSON.parse(said.json) as Beginning;
  if (beginning === undefined || beginning.problem !== undefined) {
    console.error(`auwla: there is no WebGL for this <canvas>: ${beginning?.problem ?? 'the page is not on the screen yet.'}`);
    return null;
  }
  const { node } = canvas;
  const gl = new Kind({
    node,
    name,
    get width() { return canvas.width; },
    get height() { return canvas.height; },
    stored,
  }, device, attributes, beginning);
  const held = typeof WeakRef === 'function' ? new WeakRef<WebGLContext>(gl) : undefined;
  living.push({ gl: held === undefined ? () => gl : () => held.deref(), name });
  return {
    context: gl,
    sizeChanged: () => gl.sizeChanged(),
    picture: () => gl.picture(),
    address: (type, quality) => gl.address(type, quality),
  };
}

/** Have the page's canvases know WebGL, and the page the names a browser has for it. */
function install(device: Device): void {
  addContext('webgl', (canvas, place, given) => begin(device, WebGLRenderingContext, canvas, place, given));
  addContext('experimental-webgl', (canvas, place, given) => begin(device, WebGLRenderingContext, canvas, place, given));
  addContext('webgl2', (canvas, place, given) => begin(device, WebGL2RenderingContext, canvas, place, given));

  holdFramesWhile(() => device.isBehind());

  defineMissing('WebGLRenderingContext', WebGLRenderingContext);
  defineMissing('WebGL2RenderingContext', WebGL2RenderingContext);
  for (const [name, kind] of Object.entries(objects)) {
    if (name.startsWith('WebGL') && name !== 'WebGLObject') {
      defineMissing(name, kind);
    }
  }
}

if (__MAIN_THREAD__) {
  let device: Device | undefined;
  // Lynx says what it runs on only once there is a page. None of the app's modules has run by then.
  onPage(() => {
    if (device === undefined) {
      device = deviceHere();
      if (device === undefined) {
        return;
      }
      install(device);
    }
    living = [];
    device.open();
  });
}

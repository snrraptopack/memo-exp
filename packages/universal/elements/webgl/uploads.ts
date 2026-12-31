/**
 * Pixels for a texture: `texImage2D` and its like. An app gives them as numbers, as an `ImageData`, or as a picture: an
 * `<img>`, an `Image`, an `ImageBitmap` or another `<canvas>`.
 *
 * All of them are one command, `upload`. The device turns a picture into the numbers that the texture's format asks for, and
 * turns rows over or multiplies by the alpha where `pixelStorei` says so. A page is no place for that: Lynx only interprets
 * it, and a photo has millions of numbers.
 */
import { ImageData } from '../canvas/context';
import { sourceOf } from '../canvas/pictures';
import { addMethods, bytesOf, INVALID_OPERATION, INVALID_VALUE, WebGLContext, type Memory } from './context';
import { numberOf } from './commands';

const UPLOAD = numberOf('upload');

/** What an upload is, as bits of its first word. */
export const FLAGS = {
  /** Into a texture that is there: `texSubImage2D`. */
  part: 1,
  /** With a depth: `texImage3D`. */
  deep: 2,
  /** The rows from the last to the first: `UNPACK_FLIP_Y_WEBGL`. */
  turned: 4,
  /** `UNPACK_PREMULTIPLY_ALPHA_WEBGL`. */
  multiplied: 8,
  /** `compressedTexImage2D`. */
  compressed: 16,
  /** A picture that the device has, by its place in the list beside the commands. */
  picture: 32,
  /** The bytes are red, green, blue and alpha, whatever the format: an `ImageData`. */
  colors: 64,
  /** From the buffer that is bound for pixels, at a place in it. */
  buffer: 128,
} as const;

/** Where the pixels go. A width below 0 is the picture's own. */
interface Place {
  readonly flags: number;
  readonly target: number;
  readonly level: number;
  /** How the texture keeps them, for one that is made. */
  readonly inside: number;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly width: number;
  readonly height: number;
  readonly depth?: number;
  readonly format: number;
  readonly type: number;
}

/** Numbers an app gave, a picture, a place in a buffer, or nothing: an empty texture. */
type Given = Memory | ImageData | object | number | null | undefined;

const [FLOAT, HALF_FLOAT, HALF_FLOAT_OES] = [0x1406, 0x140b, 0x8d61];

/**
 * How OpenGL ES 3 calls what the first WebGL keeps as `internal`: there a texture's format is also how it is kept, and the
 * type says the rest. The second names each by itself, and only a few of the first's go through as they are.
 */
function kept(internal: number, type: number): number {
  switch (internal) {
    case 0x1908:
      return type === FLOAT ? 0x8814 : type === HALF_FLOAT ? 0x881a : internal;
    case 0x1907:
      return type === FLOAT ? 0x8815 : type === HALF_FLOAT ? 0x881b : internal;
    case 0x1902:
      return type === 0x1405 ? 0x81a6 : 0x81a5;
    case 0x84f9:
      return 0x88f0;
    case 0x8c40:
      return 0x8c41;
    case 0x8c42:
      return 0x8c43;
    default:
      return internal;
  }
}

function write(gl: WebGLContext, place: Place, given: Given, from = 0): void {
  let { flags, width, height, format, inside } = place;
  const type = place.type === HALF_FLOAT_OES ? HALF_FLOAT : place.type;
  if (!gl.isWebGL2) {
    inside = kept(inside, type);
    // `EXT_sRGB` names the format so too.
    format = format === 0x8c40 ? 0x1907 : format === 0x8c42 ? 0x1908 : format;
  }

  let picture = -1;
  let bytes: Uint8Array | undefined;
  let more = 0;
  if (typeof given === 'number') {
    if (gl.bufferAt(0x88ec) === null) {
      gl.fail(INVALID_OPERATION, 'pixels from a place in a buffer, without a buffer.');
      return;
    }
    flags |= FLAGS.buffer;
    more = given;
  } else if (given === null || given === undefined) {
    if ((flags & (FLAGS.part | FLAGS.compressed)) !== 0) {
      gl.fail(INVALID_VALUE, 'there are no pixels to put in the texture.');
      return;
    }
  } else if (ArrayBuffer.isView(given) || given instanceof ArrayBuffer) {
    bytes = bytesOf(given as Memory, from);
  } else if (given instanceof ImageData || isPixels(given)) {
    flags |= FLAGS.colors;
    bytes = bytesOf(given.data as Memory);
    more = given.width;
    width = width < 0 ? given.width : width;
    height = height < 0 ? given.height : height;
  } else {
    const source = sourceOf(given);
    if (source === undefined) {
      gl.fail(INVALID_VALUE, 'a texture was given an <img> without a src.');
      return;
    }
    flags |= FLAGS.picture;
    picture = gl.commands.picture(source);
  }
  if ((flags & (FLAGS.compressed | FLAGS.buffer)) === 0) {
    flags |= (gl.store.get(0x9240) ? FLAGS.turned : 0) | (gl.store.get(0x9241) ? FLAGS.multiplied : 0);
  }
  gl.commands.addBytes(
    UPLOAD,
    [flags, place.target, place.level, inside, place.x ?? 0, place.y ?? 0, place.z ?? 0, width, height, place.depth ?? 1, format, type, picture, more],
    bytes ?? NOTHING,
  );
  gl.relieve();
}

const NOTHING = new Uint8Array(0);

/** An `ImageData` of another making, as a library's own. */
function isPixels(given: object): given is ImageData {
  const { data, width, height } = given as Partial<ImageData>;
  return ArrayBuffer.isView(data) && typeof width === 'number' && typeof height === 'number';
}

/** `texImage2D(target, level, internalformat, format, type, picture)`, or with a size, and then pixels. */
function texImage2D(this: WebGLContext, target: number, level: number, inside: number, ...rest: unknown[]): void {
  if (rest.length <= 3) {
    const [format, type, picture] = rest as [number, number, object];
    write(this, { flags: 0, target, level, inside, width: -1, height: -1, format, type }, picture);
  } else {
    const [width, height, , format, type, given, from] = rest as [number, number, number, number, number, Given, number?];
    write(this, { flags: 0, target, level, inside, width, height, format, type }, given, from);
  }
}

/** `texSubImage2D(target, level, x, y, format, type, picture)`, or with a size, and then pixels. */
function texSubImage2D(this: WebGLContext, target: number, level: number, x: number, y: number, ...rest: unknown[]): void {
  if (rest.length <= 3) {
    const [format, type, picture] = rest as [number, number, object];
    write(this, { flags: FLAGS.part, target, level, inside: 0, x, y, width: -1, height: -1, format, type }, picture);
  } else {
    const [width, height, format, type, given, from] = rest as [number, number, number, number, Given, number?];
    write(this, { flags: FLAGS.part, target, level, inside: 0, x, y, width, height, format, type }, given, from);
  }
}

/** Numbers that are packed already go as they are. `length` is how many of them, for an app that gives a larger array. */
function compressed(gl: WebGLContext, place: Omit<Place, 'type'>, given: Memory | number, from = 0, length = 0): void {
  if (typeof given === 'number') {
    // `(…, imageSize, offset)`: from a buffer.
    gl.commands.addBytes(UPLOAD, [
      place.flags | FLAGS.compressed | FLAGS.buffer, place.target, place.level, place.inside, place.x ?? 0, place.y ?? 0, place.z ?? 0,
      place.width, place.height, place.depth ?? 1, place.format, given, -1, from,
    ], NOTHING);
  } else {
    write(gl, { ...place, flags: place.flags | FLAGS.compressed, type: 0 }, bytesOf(given, from, length));
  }
}

function compressedTexImage2D(this: WebGLContext, target: number, level: number, inside: number, width: number, height: number, _border: number, given: Memory | number, from?: number, length?: number): void {
  compressed(this, { flags: 0, target, level, inside, width, height, format: inside }, given, from, length);
}

function compressedTexSubImage2D(this: WebGLContext, target: number, level: number, x: number, y: number, width: number, height: number, format: number, given: Memory | number, from?: number, length?: number): void {
  compressed(this, { flags: FLAGS.part, target, level, inside: format, x, y, width, height, format }, given, from, length);
}

addMethods(WebGLContext, { texImage2D, texSubImage2D, compressedTexImage2D, compressedTexSubImage2D });

/** Those with a depth, which only the second version has. */
export const DEEP_UPLOADS = {
  texImage3D(this: WebGLContext, target: number, level: number, inside: number, width: number, height: number, depth: number, _border: number, format: number, type: number, given: Given, from?: number): void {
    write(this, { flags: FLAGS.deep, target, level, inside, width, height, depth, format, type }, given, from);
  },
  texSubImage3D(this: WebGLContext, target: number, level: number, x: number, y: number, z: number, width: number, height: number, depth: number, format: number, type: number, given: Given, from?: number): void {
    write(this, { flags: FLAGS.deep | FLAGS.part, target, level, inside: 0, x, y, z, width, height, depth, format, type }, given, from);
  },
  compressedTexImage3D(this: WebGLContext, target: number, level: number, inside: number, width: number, height: number, depth: number, _border: number, given: Memory | number, from?: number, length?: number): void {
    compressed(this, { flags: FLAGS.deep, target, level, inside, width, height, depth, format: inside }, given, from, length);
  },
  compressedTexSubImage3D(this: WebGLContext, target: number, level: number, x: number, y: number, z: number, width: number, height: number, depth: number, format: number, given: Memory | number, from?: number, length?: number): void {
    compressed(this, { flags: FLAGS.deep | FLAGS.part, target, level, inside: format, x, y, z, width, height, depth, format }, given, from, length);
  },
};

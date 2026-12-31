/**
 * What a WebGL context has the graphics chip do, as numbers in one piece of memory. The same on every platform.
 *
 * A scene is thousands of calls a frame, and a call out of the page costs far more than what it does there. So a context
 * writes its calls down, one after the other, and the platform's player is given all of a frame's at once (`device.ts`):
 *
 *     blendFunc(1, 771)   ──▶   [its number, 2, 1, 771]      the number, how many words follow, and those
 *
 * A word is four bytes, the lowest first: a whole number, or a number with a fraction. Bytes, as of a picture, come last in
 * their command and fill its last word. A text goes beside them, and a picture that the platform has loaded goes by its
 * name: the command has only the place of it in a list.
 *
 * The numbers for WebGL's own values (`gl.TRIANGLES`) are those of OpenGL ES 3, which each player calls. What WebGL has
 * otherwise than that is settled on this side wherever it can be, so that no player has to do it again.
 */
import type { Source } from '../canvas/pictures';

/**
 * Every command, with what it takes: `i` for a whole number and `f` for one with a fraction. `*` stands for what differs
 * from call to call. **A command's number is its place in this list**, and each platform's player has the same numbers under
 * the same names (`android/GlCommands.java`). A test compares every player with this list, so none can fall behind it.
 */
const LIST = 'resize ii,create iii,drop ii,'
  // The state, as WebGL's own functions of these names take it.
  + 'activeTexture i,blendColor ffff,blendEquation i,blendEquationSeparate ii,blendFunc ii,blendFuncSeparate iiii,clear i,'
  + 'clearColor ffff,clearDepth f,clearStencil i,colorMask iiii,cullFace i,depthFunc i,depthMask i,depthRange ff,disable i,'
  + 'enable i,finish ,flush ,frontFace i,generateMipmap i,hint ii,lineWidth f,polygonOffset ff,sampleCoverage fi,'
  + 'scissor iiii,stencilFunc iii,stencilFuncSeparate iiii,stencilMask i,stencilMaskSeparate ii,stencilOp iii,'
  + 'stencilOpSeparate iiii,texParameterf iif,texParameteri iii,viewport iiii,copyTexImage2D iiiiiiii,'
  + 'copyTexSubImage2D iiiiiiii,renderbufferStorage iiii,readBuffer i,copyBufferSubData iiiii,blitFramebuffer iiiiiiiiii,'
  + 'clearBufferfi iifi,beginTransformFeedback i,endTransformFeedback ,pauseTransformFeedback ,resumeTransformFeedback ,'
  + 'texStorage2D iiiii,texStorage3D iiiiii,copyTexSubImage3D iiiiiiiii,renderbufferStorageMultisample iiiii,pixelStorei ii,'
  // What is drawn.
  + 'drawArrays iii,drawArraysInstanced iiii,drawElements iiii,drawElementsInstanced iiiii,drawRangeElements iiiiii,'
  // Attributes, uniforms and buffers.
  + 'disableVertexAttribArray i,enableVertexAttribArray i,vertexAttribDivisor ii,vertexAttrib4f iffff,vertexAttribI4i iiiii,'
  + 'vertexAttribI4ui iiiii,vertexAttribPointer iiiiii,vertexAttribIPointer iiiii,uniformFloats *,uniformInts *,'
  + 'uniformUints *,uniformMatrix *,uniformBlockBinding iii,bufferSize iii,bufferData *,bufferSubData *,clearBufferfv iiffff,'
  + 'clearBufferiv iiiiii,clearBufferuiv iiiiii,'
  // Objects, by their numbers.
  + 'attachShader ii,detachShader ii,bindAttribLocation iii,bindBuffer ii,bindBufferBase iii,bindBufferRange iiiii,'
  + 'bindFramebuffer ii,bindRenderbuffer ii,bindSampler ii,bindTexture ii,bindTransformFeedback i,bindVertexArray i,'
  + 'framebufferRenderbuffer iii,framebufferTexture2D iiiii,framebufferTextureLayer iiiii,compileShader i,shaderSource ii,'
  + 'linkProgram i,useProgram i,validateProgram i,samplerParameterf iif,samplerParameteri iii,beginQuery ii,endQuery i,'
  + 'fenceSync i,transformFeedbackVaryings *,drawBuffers *,invalidateFramebuffer *,invalidateSubFramebuffer *,'
  // Pixels.
  + 'upload *,readPixelsToBuffer iiiiiii';

/** What a command takes, by its name. */
export const SHAPES: ReadonlyMap<string, string> = new Map(LIST.split(',').map((entry) => entry.split(' ') as [string, string]));

const NUMBERS = new Map([...SHAPES.keys()].map((name, number) => [name, number]));

/** The number of the command `name`. */
export function numberOf(name: string): number {
  const number = NUMBERS.get(name);
  if (number === undefined) {
    throw new Error(`auwla: WebGL has no command "${name}".`);
  }
  return number;
}

/** How many words there is room for at first. A frame of a small scene needs fewer. */
const FIRST_ROOM = 4096;
/** More than this is not kept for the next frame: it was for a picture or a model that has been sent. */
const MOST_KEPT = 262_144;

/** A picture that the platform has, or will have. */
interface UsedPicture {
  readonly source: Source;
  /** Done when it is there or not to be had. Undefined for one that is there. */
  pending: Promise<void> | undefined;
}

/** What a device is given. */
export interface Batch {
  readonly commands: ArrayBuffer;
  readonly texts: readonly string[];
  /** The names of the pictures. Empty for one that could not be loaded. */
  readonly pictures: readonly string[];
}

/** The commands that the device has not been given yet. */
export class Commands {
  ints = new Int32Array(FIRST_ROOM);
  floats = new Float32Array(this.ints.buffer);
  /** How many words are written. */
  length = 0;
  private texts: string[] = [];
  private pictures: UsedPicture[] = [];

  /** `onFirst` is called as something is written where there was nothing. */
  constructor(private readonly onFirst: () => void) {}

  /** Begin the command `number`, with `count` words after it, and give the place of the first of them. */
  start(number: number, count: number): number {
    const at = this.length + 2;
    if (this.length === 0) {
      this.onFirst();
    }
    if (at + count > this.ints.length) {
      this.grow(at + count);
    }
    this.ints[at - 2] = number;
    this.ints[at - 1] = count;
    this.length = at + count;
    return at;
  }

  /** A command of one whole number. */
  one(number: number, value: number): void {
    const at = this.start(number, 1);
    this.ints[at] = value;
  }

  /** A command of two. */
  two(number: number, first: number, second: number): void {
    const at = this.start(number, 2);
    const { ints } = this;
    ints[at] = first;
    ints[at + 1] = second;
  }

  /**
   * A command of whole numbers alone, for those that are not in a hurry. The list for `values` and the call that copies it cost
   * more than all the rest where JavaScript is only interpreted, so what a scene calls for each of its shapes does without.
   */
  add(number: number, ...values: number[]): void {
    // First: there may be more room, in other memory, after it.
    const at = this.start(number, values.length);
    this.ints.set(values, at);
  }

  /** The same with the number of `bytes` after the values, and then those. */
  addBytes(number: number, values: readonly number[], bytes: Uint8Array): void {
    const at = this.start(number, values.length + 1 + Math.ceil(bytes.length / 4));
    this.ints.set(values, at);
    this.ints[at + values.length] = bytes.length;
    new Uint8Array(this.ints.buffer).set(bytes, (at + values.length + 1) * 4);
  }

  /** The place of `text` in the list beside the commands. */
  text(text: string): number {
    return this.texts.push(text) - 1;
  }

  /** The same for a picture. */
  picture(source: Source): number {
    const used: UsedPicture = { source, pending: undefined };
    if (source.bitmap === undefined) {
      used.pending = source.pending?.then(() => { used.pending = undefined; });
    }
    return this.pictures.push(used) - 1;
  }

  /** What must be there before the device can have these, if anything. */
  get pending(): Promise<unknown> | undefined {
    const waits = this.pictures.flatMap(({ pending }) => (pending === undefined ? [] : [pending]));
    return waits.length === 0 ? undefined : Promise.all(waits);
  }

  /** All of them, for the device. There are none any more after this. */
  take(): Batch {
    const batch: Batch = {
      commands: this.ints.buffer.slice(0, this.length * 4) as ArrayBuffer,
      texts: this.texts,
      pictures: this.pictures.map(({ source }) => source.bitmap?.id ?? ''),
    };
    this.length = 0;
    this.texts = [];
    this.pictures = [];
    if (this.ints.length > MOST_KEPT) {
      this.ints = new Int32Array(FIRST_ROOM);
      this.floats = new Float32Array(this.ints.buffer);
    }
    return batch;
  }

  private grow(least: number): void {
    const larger = new Int32Array(Math.max(least, this.ints.length * 2));
    larger.set(this.ints.subarray(0, this.length));
    this.ints = larger;
    this.floats = new Float32Array(larger.buffer);
  }
}

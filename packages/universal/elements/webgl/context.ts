/**
 * `canvas.getContext('webgl')`: OpenGL as a browser gives it to a page, and what `webgl2` has in common with it
 * (`context-2.ts`).
 *
 * Each function writes down what is to be done (`commands.ts`), and the device does it when the page is flushed
 * (`device.ts`). What an app asks for is answered here from what it has done so far, where that is enough. The rest is
 * asked of the device, which first does all that was written down until then: a wait, so there are few of those.
 *
 * What WebGL refuses and OpenGL ES does not say, or what would read memory that is no one's, is refused here.
 *
 * https://registry.khronos.org/webgl/specs/latest/1.0/
 */
import { markHandle } from '@auwla/runtime/client';
import { beforeFlush } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import type { Bitmap } from '../canvas/paint';
import { newName, type Source } from '../canvas/pictures';
import { Commands, numberOf, SHAPES } from './commands';
import type { Answer, Device } from './device';
import { extensionNames, makeExtension } from './extensions';
import {
  KIND, WebGLActiveInfo, WebGLBuffer, WebGLFramebuffer, WebGLObject, WebGLProgram, WebGLRenderbuffer, WebGLShader, WebGLShaderPrecisionFormat,
  WebGLTexture, WebGLUniformLocation, WebGLVertexArrayObject, type Attribute, type Compiled, type Linked, type WebGLSampler, type WebGLTransformFeedback,
} from './objects';

export const [INVALID_ENUM, INVALID_VALUE, INVALID_OPERATION] = [0x500, 0x501, 0x502];
const [ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER] = [0x8892, 0x8893];
const [FRAMEBUFFER, READ_FRAMEBUFFER, DRAW_FRAMEBUFFER, RENDERBUFFER] = [0x8d40, 0x8ca8, 0x8ca9, 0x8d41];
const [DEPTH_ATTACHMENT, STENCIL_ATTACHMENT, DEPTH_STENCIL_ATTACHMENT] = [0x8d00, 0x8d20, 0x821a];
const [DEPTH_STENCIL, DEPTH24_STENCIL8] = [0x84f9, 0x88f0];
const TEXTURE0 = 0x84c0;
const [BACK, COLOR_ATTACHMENT0] = [0x405, 0x8ce0];
/**
 * What the canvas calls its parts, by the names that a framebuffer has for them. A command always has those, as the canvas may be
 * a framebuffer like any other to the device: `BACK` and `COLOR`, `DEPTH`, `STENCIL`.
 */
const OWN_PARTS: Readonly<Record<number, number>> = { [BACK]: COLOR_ATTACHMENT0, 0x1800: COLOR_ATTACHMENT0, 0x1801: DEPTH_ATTACHMENT, 0x1802: STENCIL_ATTACHMENT };

/** So many words are not kept until the page is flushed: the device can begin with them. */
const MANY_WORDS = 2_000_000;

/** `getContextAttributes()`. */
export interface ContextAttributes {
  readonly alpha: boolean;
  readonly antialias: boolean;
  readonly depth: boolean;
  readonly desynchronized: boolean;
  readonly failIfMajorPerformanceCaveat: boolean;
  readonly powerPreference: string;
  readonly premultipliedAlpha: boolean;
  readonly preserveDrawingBuffer: boolean;
  readonly stencil: boolean;
  readonly xrCompatible: boolean;
}

/** What the device says as a context begins. */
export interface Beginning {
  /** The limits, by their numbers: `MAX_TEXTURE_SIZE`. */
  readonly limits: Readonly<Record<string, number>>;
  /** Six for each stage: low, medium and high, of numbers with a fraction and then of whole ones, each `[from, to, bits]`. */
  readonly precisions: Readonly<Record<string, readonly (readonly [number, number, number])[]>>;
  /** OpenGL's own extensions, which WebGL's stand on. */
  readonly extensions: readonly string[];
  readonly vendor: string;
  readonly renderer: string;
  /** Why there is no context, if there is none. */
  readonly problem?: string;
}

/** What a context needs of its canvas. */
export interface GlCanvas {
  readonly node: NativeNode;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** A picture that the platform has by this name now, for as long as someone here has what this gives. */
  stored(name: string, width: number, height: number): Bitmap;
}

export type Numbers = ArrayLike<number>;
/** An `ArrayBuffer`, or a part of one. */
export type Memory = ArrayBufferLike | ArrayBufferView;

const NOT_LINKED: Linked = { linked: false, log: '', uniforms: [], attributes: [], blocks: [], varyings: [] };

/** What `getParameter` asks the device for, by what comes back. The number of values is before each list. */
const ASKED: Readonly<Record<'floats' | 'ints' | 'booleans', Readonly<Record<number, readonly number[]>>>> = {
  floats: { 1: [0xb73, 0xb21, 0x2a00, 0x8038, 0x80aa], 2: [0xb70], 4: [0xc22, 0x8005] },
  ints: { 4: [0xba2, 0xc10] },
  booleans: { 1: [0xb72, 0x80ab, 0xb44, 0xb71, 0xbd0, 0xbe2, 0x8037, 0x80a0, 0x809e, 0xc11, 0xb90, 0x8c89, 0x8e23, 0x8e24], 4: [0xc23] },
};

/** The buffers' `…_BINDING`, by what they are bound to. */
const BUFFER_BINDINGS: Readonly<Record<number, number>> = {
  0x8894: ARRAY_BUFFER, 0x88ed: 0x88eb, 0x88ef: 0x88ec, 0x8a28: 0x8a11, 0x8c8f: 0x8c8e, 0x8f36: 0x8f36, 0x8f37: 0x8f37,
};
/** The textures'. */
const TEXTURE_BINDINGS: Readonly<Record<number, number>> = { 0x8069: 0xde1, 0x8514: 0x8513, 0x806a: 0x806f, 0x8c1d: 0x8c1a };

const code = {
  attachShader: numberOf('attachShader'), bindAttribLocation: numberOf('bindAttribLocation'), bindBuffer: numberOf('bindBuffer'),
  bindFramebuffer: numberOf('bindFramebuffer'), bindRenderbuffer: numberOf('bindRenderbuffer'), bindTexture: numberOf('bindTexture'),
  bindVertexArray: numberOf('bindVertexArray'), bufferData: numberOf('bufferData'), bufferSize: numberOf('bufferSize'),
  bufferSubData: numberOf('bufferSubData'), compileShader: numberOf('compileShader'), create: numberOf('create'),
  detachShader: numberOf('detachShader'), drawArrays: numberOf('drawArrays'), drawArraysInstanced: numberOf('drawArraysInstanced'),
  drawBuffers: numberOf('drawBuffers'), drawElements: numberOf('drawElements'), drawElementsInstanced: numberOf('drawElementsInstanced'),
  drop: numberOf('drop'), activeTexture: numberOf('activeTexture'), framebufferRenderbuffer: numberOf('framebufferRenderbuffer'),
  framebufferTexture2D: numberOf('framebufferTexture2D'), linkProgram: numberOf('linkProgram'), pixelStorei: numberOf('pixelStorei'),
  readPixelsToBuffer: numberOf('readPixelsToBuffer'), renderbufferStorage: numberOf('renderbufferStorage'), resize: numberOf('resize'),
  shaderSource: numberOf('shaderSource'), uniformFloats: numberOf('uniformFloats'), uniformInts: numberOf('uniformInts'),
  uniformMatrix: numberOf('uniformMatrix'), uniformUints: numberOf('uniformUints'), useProgram: numberOf('useProgram'),
  validateProgram: numberOf('validateProgram'), vertexAttrib4f: numberOf('vertexAttrib4f'), vertexAttribDivisor: numberOf('vertexAttribDivisor'),
  vertexAttribPointer: numberOf('vertexAttribPointer'), enableVertexAttribArray: numberOf('enableVertexAttribArray'),
  disableVertexAttribArray: numberOf('disableVertexAttribArray'),
};

export abstract class WebGLContext {
  readonly canvas: unknown;
  drawingBufferColorSpace = 'srgb';
  unpackColorSpace = 'srgb';
  abstract readonly isWebGL2: boolean;

  /** @internal */
  readonly commands = new Commands(() => this.showSoon());
  /** @internal */
  program: WebGLProgram | null = null;
  /** @internal */
  framebuffer: WebGLFramebuffer | null = null;
  /** @internal */
  readFramebuffer: WebGLFramebuffer | null = null;
  private renderbuffer: WebGLRenderbuffer | null = null;
  /** The buffers, by what they are bound to. The one for elements belongs to the vertex array. @internal */
  readonly buffers = new Map<number, WebGLBuffer | null>();
  /** What is bound as an app that has no vertex array of its own draws. @internal */
  readonly ownVertexArray: WebGLVertexArrayObject;
  /** @internal */
  vertexArray: WebGLVertexArrayObject;
  /** The textures, by the kind and the unit: `kind * 64 + unit`. */
  private readonly textures = new Map<number, WebGLTexture | null>();
  /** @internal */
  readonly samplers: (WebGLSampler | null)[] = [];
  /** @internal */
  transformFeedback: WebGLTransformFeedback | null = null;
  /** @internal */
  unit = 0;
  /** `pixelStorei`. @internal */
  readonly store = new Map<number, number>([[0xcf5, 4], [0xd05, 4], [0x9243, 0x9244]]);
  /** The attributes that are not read from a buffer: `vertexAttrib4f`. @internal */
  readonly constants = new Map<number, Float32Array | Int32Array | Uint32Array>();
  /** @internal */
  readonly compressedFormats = new Set<number>();
  private readonly extensions = new Map<string, object>();
  private error = 0;
  private hasDrawn = false;
  private isWaiting = false;
  private isLost = false;

  constructor(
    private readonly surface: GlCanvas,
    private readonly device: Device,
    private readonly attributes: ContextAttributes,
    /** @internal */ readonly beginning: Beginning,
  ) {
    markHandle(this);
    this.canvas = surface.node;
    // OpenGL ES reads the memory of the app itself where a vertex array of nobody's has no buffer. In one of ours it does not.
    this.ownVertexArray = this.make(new WebGLVertexArrayObject(this), KIND.vertexArray);
    this.vertexArray = this.ownVertexArray;
    this.commands.add(code.bindVertexArray, this.vertexArray.id);
  }

  get drawingBufferWidth(): number {
    return Math.max(1, Math.min(this.surface.width, this.limit(0xd33)));
  }

  get drawingBufferHeight(): number {
    return Math.max(1, Math.min(this.surface.height, this.limit(0xd33)));
  }

  // ---- To the device, and from it --------------------------------------------------------------

  /** Have the next flush show what is drawn until then. */
  private showSoon(): void {
    if (!this.isWaiting) {
      this.isWaiting = true;
      beforeFlush(() => this.show());
    }
  }

  private show(): void {
    this.isWaiting = false;
    if (this.isLost) {
      this.commands.take();
      return;
    }
    const { pending } = this.commands;
    if (pending !== undefined) {
      // A picture in it is still being loaded. What is on the screen stays until then.
      this.isWaiting = true;
      void pending.then(() => this.show());
      return;
    }
    if (this.commands.length > 0 || this.hasDrawn) {
      this.device.tell(this.surface.name, this.commands.take(), this.hasDrawn);
      this.hasDrawn = false;
    }
  }

  /** Something was drawn, or taken away, where the app draws now. @internal */
  drawn(): void {
    if (this.framebuffer === null && !this.hasDrawn) {
      this.hasDrawn = true;
      this.showSoon();
    }
  }

  /** Much was written down, as for a picture: the device may begin. @internal */
  relieve(): void {
    if (this.commands.length > MANY_WORDS && this.commands.pending === undefined) {
      this.device.tell(this.surface.name, this.commands.take(), false);
    }
  }

  private answer(ask: string, numbers: readonly number[] = [], texts: readonly string[] = []): Answer | undefined {
    if (this.isLost) {
      return undefined;
    }
    if (this.commands.pending !== undefined) {
      console.warn('auwla: WebGL was asked something while a picture given to it is still being loaded, so that one stays empty. Wait for its load event first.');
    }
    return this.device.ask(this.surface.name, this.commands.take(), { ask, numbers, texts });
  }

  /** What the device says to a question, after it has done everything until now. @internal */
  asked<Said>(ask: string, ...numbers: number[]): Said | undefined {
    const said = this.answer(ask, numbers)?.json;
    return said === undefined ? undefined : JSON.parse(said) as Said;
  }

  /** The same about something with a name. @internal */
  askedOf<Said>(ask: string, number: number, name: string): Said | undefined {
    const said = this.answer(ask, [number], [name])?.json;
    return said === undefined ? undefined : JSON.parse(said) as Said;
  }

  /** The same where it answers with bytes. @internal */
  askedBytes(ask: string, ...numbers: number[]): Uint8Array | undefined {
    const bytes = this.answer(ask, numbers)?.bytes;
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  }

  /** A call that WebGL refuses. It does nothing but this, and says why in the log. @internal */
  fail(error: number, why: string): void {
    this.error ||= error;
    console.warn(`auwla: WebGL: ${why}`);
  }

  getError(): number {
    const { error } = this;
    this.error = 0;
    return error !== 0 ? error : this.asked<number>('error') ?? 0;
  }

  isContextLost(): boolean {
    return this.isLost;
  }

  /** @internal */
  isOnPage(): boolean {
    return this.surface.node.isConnected;
  }

  /**
   * The canvas is off the page. Tell the device what waits for the next frame, as there may be none: a renderer that is closed
   * takes back all that it made. The device then lets go of the memory that it draws the canvas in, and takes it again when
   * there is more to do. Not where the app may still want what is on the canvas. @internal
   */
  rest(): void {
    if (!this.hasDrawn && this.commands.pending === undefined && !this.attributes.preserveDrawingBuffer) {
      this.answer('rest');
    }
  }

  /** `WEBGL_lose_context`: the device lets go of everything. @internal */
  lose(): void {
    if (!this.isLost) {
      this.answer('lose');
      this.isLost = true;
      this.surface.node.fire('webglcontextlost', false);
    }
  }

  getContextAttributes(): ContextAttributes {
    return { ...this.attributes };
  }

  /** Nothing to wait for: there are no other glasses than the phone. */
  makeXRCompatible(): Promise<void> {
    return Promise.reject(new DOMException('a native app shows no XR.', 'InvalidStateError'));
  }

  // ---- For the canvas (`canvas.ts`) ------------------------------------------------------------

  /** Its `width` or `height` was set, which empties it. @internal */
  sizeChanged(): void {
    this.commands.add(code.resize, this.drawingBufferWidth, this.drawingBufferHeight);
    this.drawnOnCanvas();
  }

  private drawnOnCanvas(): void {
    this.hasDrawn = true;
    this.showSoon();
  }

  /** What is on it now, as a picture for a canvas or a texture. @internal */
  picture(): Source {
    const { drawingBufferWidth: width, drawingBufferHeight: height } = this;
    const id = newName();
    this.answer('picture', [], [id]);
    return { bitmap: this.surface.stored(id, width, height), pending: undefined };
  }

  /** The same as a file: `toDataURL()`. @internal */
  address(type: string, quality: number): string {
    const said = this.answer('address', [quality], [type])?.json;
    return said === undefined ? 'data:,' : JSON.parse(said) as string;
  }

  // ---- Extensions ------------------------------------------------------------------------------

  getSupportedExtensions(): string[] {
    return extensionNames(this);
  }

  getExtension(name: string): object | null {
    const known = extensionNames(this).find((other) => other.toLowerCase() === String(name).toLowerCase());
    if (known === undefined) {
      return null;
    }
    let extension = this.extensions.get(known);
    if (extension === undefined) {
      extension = makeExtension(this, known);
      this.extensions.set(known, extension);
    }
    return extension;
  }

  // ---- Objects ---------------------------------------------------------------------------------

  /** Have the device make `object`. @internal */
  make<Made extends WebGLObject>(object: Made, kind: number, more = 0): Made {
    this.commands.add(code.create, kind, object.id, more);
    return object;
  }

  /** Whether an app may use `object` here: one of another context, or one that is gone, is refused. @internal */
  takes(object: WebGLObject | null | undefined): boolean {
    if (object === null || object === undefined) {
      return true;
    }
    if (object.owner !== this || object.isDeleted) {
      this.fail(INVALID_OPERATION, object.isDeleted ? 'an object that was deleted is used.' : 'an object of another context is used.');
      return false;
    }
    object.isKnown = true;
    return true;
  }

  /** Whether there is something to delete. If so the device lets go of it. @internal */
  drop(object: WebGLObject | null | undefined, kind: number): boolean {
    if (object === null || object === undefined || object.isDeleted || !this.takes(object)) {
      return false;
    }
    object.isDeleted = true;
    this.commands.add(code.drop, kind, object.id);
    return true;
  }

  /** Whether WebGL calls it one of these. @internal */
  is(object: unknown, kind: abstract new (...args: never[]) => WebGLObject): boolean {
    return object instanceof kind && object.owner === this && object.isKnown && !object.isDeleted;
  }

  createBuffer(): WebGLBuffer {
    return this.make(new WebGLBuffer(this), KIND.buffer);
  }

  deleteBuffer(buffer: WebGLBuffer | null): void {
    if (!this.drop(buffer, KIND.buffer)) {
      return;
    }
    for (const [target, bound] of this.buffers) {
      if (bound === buffer) {
        this.buffers.set(target, null);
      }
    }
    const { vertexArray } = this;
    if (vertexArray.elements === buffer) {
      vertexArray.elements = null;
    }
    vertexArray.attributes.forEach((attribute, index) => {
      if (attribute?.buffer === buffer) {
        vertexArray.change(index, (changed) => { changed.buffer = null; });
      }
    });
  }

  isBuffer(buffer: unknown): boolean {
    return this.is(buffer, WebGLBuffer);
  }

  createFramebuffer(): WebGLFramebuffer {
    return this.make(new WebGLFramebuffer(this), KIND.framebuffer);
  }

  deleteFramebuffer(framebuffer: WebGLFramebuffer | null): void {
    if (this.drop(framebuffer, KIND.framebuffer)) {
      // The canvas's own again, which OpenGL would not do: to it that is a framebuffer as any other.
      if (this.framebuffer === framebuffer) {
        this.framebuffer = null;
        this.commands.add(code.bindFramebuffer, DRAW_FRAMEBUFFER, 0);
      }
      if (this.readFramebuffer === framebuffer) {
        this.readFramebuffer = null;
        this.commands.add(code.bindFramebuffer, READ_FRAMEBUFFER, 0);
      }
    }
  }

  isFramebuffer(framebuffer: unknown): boolean {
    return this.is(framebuffer, WebGLFramebuffer);
  }

  createRenderbuffer(): WebGLRenderbuffer {
    return this.make(new WebGLRenderbuffer(this), KIND.renderbuffer);
  }

  deleteRenderbuffer(renderbuffer: WebGLRenderbuffer | null): void {
    if (this.drop(renderbuffer, KIND.renderbuffer) && this.renderbuffer === renderbuffer) {
      this.renderbuffer = null;
    }
  }

  isRenderbuffer(renderbuffer: unknown): boolean {
    return this.is(renderbuffer, WebGLRenderbuffer);
  }

  createTexture(): WebGLTexture {
    return this.make(new WebGLTexture(this), KIND.texture);
  }

  deleteTexture(texture: WebGLTexture | null): void {
    if (this.drop(texture, KIND.texture)) {
      for (const [place, bound] of this.textures) {
        if (bound === texture) {
          this.textures.set(place, null);
        }
      }
    }
  }

  isTexture(texture: unknown): boolean {
    return this.is(texture, WebGLTexture);
  }

  // ---- What is bound ---------------------------------------------------------------------------

  bindBuffer(target: number, buffer: WebGLBuffer | null): void {
    if (!this.takes(buffer)) {
      return;
    }
    if (target === ELEMENT_ARRAY_BUFFER) {
      this.vertexArray.elements = buffer ?? null;
    } else {
      this.buffers.set(target, buffer ?? null);
    }
    this.commands.two(code.bindBuffer, target, buffer?.id ?? 0);
  }

  /** @internal */
  bufferAt(target: number): WebGLBuffer | null {
    return target === ELEMENT_ARRAY_BUFFER ? this.vertexArray.elements : this.buffers.get(target) ?? null;
  }

  bindFramebuffer(target: number, framebuffer: WebGLFramebuffer | null): void {
    if (!this.takes(framebuffer)) {
      return;
    }
    if (target !== READ_FRAMEBUFFER) {
      this.framebuffer = framebuffer ?? null;
    }
    if (target !== DRAW_FRAMEBUFFER) {
      this.readFramebuffer = framebuffer ?? null;
    }
    this.commands.two(code.bindFramebuffer, target, framebuffer?.id ?? 0);
  }

  bindRenderbuffer(target: number, renderbuffer: WebGLRenderbuffer | null): void {
    if (this.takes(renderbuffer)) {
      this.renderbuffer = renderbuffer ?? null;
      this.commands.add(code.bindRenderbuffer, target, renderbuffer?.id ?? 0);
    }
  }

  activeTexture(texture: number): void {
    this.unit = texture - TEXTURE0;
    this.commands.one(code.activeTexture, texture);
  }

  bindTexture(target: number, texture: WebGLTexture | null): void {
    if (!this.takes(texture)) {
      return;
    }
    this.textures.set(target * 64 + this.unit, texture ?? null);
    this.commands.two(code.bindTexture, target, texture?.id ?? 0);
  }

  // ---- Buffers ---------------------------------------------------------------------------------

  bufferData(target: number, data: number | Memory | null, usage: number, from = 0, length = 0): void {
    const buffer = this.bufferAt(target);
    if (buffer === null) {
      this.fail(INVALID_OPERATION, 'bufferData without a buffer.');
      return;
    }
    buffer.usage = usage;
    if (typeof data === 'number' || data === null) {
      buffer.size = data ?? 0;
      this.commands.add(code.bufferSize, target, buffer.size, usage);
      return;
    }
    const bytes = bytesOf(data, from, length);
    buffer.size = bytes.length;
    this.commands.addBytes(code.bufferData, [target, usage], bytes);
    this.relieve();
  }

  bufferSubData(target: number, offset: number, data: Memory, from = 0, length = 0): void {
    const buffer = this.bufferAt(target);
    const bytes = bytesOf(data, from, length);
    if (buffer === null || offset < 0 || offset + bytes.length > buffer.size) {
      this.fail(buffer === null ? INVALID_OPERATION : INVALID_VALUE, buffer === null ? 'bufferSubData without a buffer.' : 'bufferSubData past the end of the buffer.');
      return;
    }
    this.commands.addBytes(code.bufferSubData, [target, offset], bytes);
    this.relieve();
  }

  getBufferParameter(target: number, name: number): number | null {
    const buffer = this.bufferAt(target);
    return buffer === null ? null : name === 0x8764 ? buffer.size : name === 0x8765 ? buffer.usage : null;
  }

  // ---- Shaders and programs --------------------------------------------------------------------

  createShader(type: number): WebGLShader {
    return this.make(new WebGLShader(this, type), KIND.shader, type);
  }

  deleteShader(shader: WebGLShader | null): void {
    this.drop(shader, KIND.shader);
  }

  isShader(shader: unknown): boolean {
    return shader instanceof WebGLShader && shader.owner === this && !shader.isDeleted;
  }

  shaderSource(shader: WebGLShader, source: string): void {
    if (this.takes(shader)) {
      shader.source = String(source);
      this.commands.add(code.shaderSource, shader.id, this.commands.text(shader.source));
    }
  }

  getShaderSource(shader: WebGLShader): string {
    return shader.source;
  }

  compileShader(shader: WebGLShader): void {
    if (this.takes(shader)) {
      shader.result = undefined;
      this.commands.add(code.compileShader, shader.id);
    }
  }

  private resultOf(shader: WebGLShader): Compiled {
    shader.result ??= this.asked<Compiled>('shader', shader.id);
    return shader.result ?? { compiled: false, log: '' };
  }

  getShaderParameter(shader: WebGLShader, name: number): number | boolean | null {
    switch (name) {
      case 0x8b4f:
        return shader.type;
      case 0x8b80:
        return shader.isDeleted;
      case 0x8b81:
        return this.resultOf(shader).compiled;
      default:
        this.fail(INVALID_ENUM, 'getShaderParameter does not know this name.');
        return null;
    }
  }

  getShaderInfoLog(shader: WebGLShader): string {
    return this.resultOf(shader).log;
  }

  getShaderPrecisionFormat(stage: number, precision: number): WebGLShaderPrecisionFormat | null {
    const found = this.beginning.precisions[stage]?.[precision - 0x8df0];
    return found === undefined ? null : new WebGLShaderPrecisionFormat(...found);
  }

  createProgram(): WebGLProgram {
    return this.make(new WebGLProgram(this), KIND.program);
  }

  deleteProgram(program: WebGLProgram | null): void {
    this.drop(program, KIND.program);
  }

  isProgram(program: unknown): boolean {
    return program instanceof WebGLProgram && program.owner === this && !program.isDeleted;
  }

  attachShader(program: WebGLProgram, shader: WebGLShader): void {
    if (this.takes(program) && this.takes(shader)) {
      program.shaders.add(shader);
      this.commands.add(code.attachShader, program.id, shader.id);
    }
  }

  detachShader(program: WebGLProgram, shader: WebGLShader): void {
    if (this.takes(program) && program.shaders.delete(shader)) {
      this.commands.add(code.detachShader, program.id, shader.id);
    }
  }

  getAttachedShaders(program: WebGLProgram): WebGLShader[] {
    return [...program.shaders];
  }

  bindAttribLocation(program: WebGLProgram, index: number, name: string): void {
    if (this.takes(program)) {
      this.commands.add(code.bindAttribLocation, program.id, index, this.commands.text(name));
    }
  }

  linkProgram(program: WebGLProgram): void {
    if (this.takes(program)) {
      program.linkedAnew();
      this.commands.add(code.linkProgram, program.id);
    }
  }

  /** What came of linking it. It is asked for once, with all that an app may want to know. @internal */
  linkedOf(program: WebGLProgram): Linked {
    if (program.linked === undefined && program.isLinkAsked) {
      program.linked = this.asked<Linked>('program', program.id);
    }
    return program.linked ?? NOT_LINKED;
  }

  getProgramParameter(program: WebGLProgram, name: number): number | boolean | null {
    switch (name) {
      case 0x8b80:
        return program.isDeleted;
      case 0x8b82:
        return this.linkedOf(program).linked;
      case 0x8b83:
        return this.asked<boolean>('validated', program.id) ?? false;
      case 0x8b85:
        return program.shaders.size;
      case 0x8b86:
        return this.linkedOf(program).uniforms.length;
      case 0x8b89:
        return this.linkedOf(program).attributes.length;
      default:
        this.fail(INVALID_ENUM, 'getProgramParameter does not know this name.');
        return null;
    }
  }

  getProgramInfoLog(program: WebGLProgram): string {
    return this.linkedOf(program).log;
  }

  validateProgram(program: WebGLProgram): void {
    if (this.takes(program)) {
      this.commands.add(code.validateProgram, program.id);
    }
  }

  useProgram(program: WebGLProgram | null): void {
    if (this.takes(program)) {
      this.program = program ?? null;
      this.commands.one(code.useProgram, program?.id ?? 0);
    }
  }

  getActiveUniform(program: WebGLProgram, index: number): WebGLActiveInfo | null {
    const [name, type, size] = this.linkedOf(program).uniforms[index] ?? [];
    return name === undefined ? null : new WebGLActiveInfo(name, type!, size!);
  }

  getActiveAttrib(program: WebGLProgram, index: number): WebGLActiveInfo | null {
    const [name, type, size] = this.linkedOf(program).attributes[index] ?? [];
    return name === undefined ? null : new WebGLActiveInfo(name, type!, size!);
  }

  getAttribLocation(program: WebGLProgram, name: string): number {
    return this.linkedOf(program).attributes.find(([other]) => other === name)?.[3] ?? -1;
  }

  getUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    this.linkedOf(program);
    const place = program.placeOf(name);
    return place === undefined ? null : new WebGLUniformLocation(place);
  }

  getUniform(program: WebGLProgram, location: WebGLUniformLocation): unknown {
    const [count, kind] = shapeOfUniform(location.type);
    const values = this.asked<number[]>('uniform', program.id, location.at, count, kind) ?? [];
    const isBoolean = location.type >= 0x8b56 && location.type <= 0x8b59;
    if (isBoolean) {
      return count === 1 ? values[0] !== 0 : values.map((value) => value !== 0);
    }
    return count === 1 ? values[0] ?? null : kind === 0 ? Float32Array.from(values) : kind === 1 ? Int32Array.from(values) : Uint32Array.from(values);
  }

  // ---- Attributes ------------------------------------------------------------------------------

  enableVertexAttribArray(index: number): void {
    this.vertexArray.change(index, (attribute) => { attribute.isEnabled = true; });
    this.commands.add(code.enableVertexAttribArray, index);
  }

  disableVertexAttribArray(index: number): void {
    this.vertexArray.change(index, (attribute) => { attribute.isEnabled = false; });
    this.commands.add(code.disableVertexAttribArray, index);
  }

  vertexAttribPointer(index: number, size: number, type: number, isNormalized: boolean, stride: number, offset: number): void {
    if (this.pointed(index, { size, type, isNormalized: Boolean(isNormalized), stride, offset, isInteger: false })) {
      this.commands.add(code.vertexAttribPointer, index, size, type, Number(Boolean(isNormalized)), stride, offset);
    }
  }

  /** Note where an attribute is read from now on. False if WebGL has it read from nowhere. @internal */
  pointed(index: number, pointer: Pick<Attribute, 'size' | 'type' | 'isNormalized' | 'stride' | 'offset' | 'isInteger'>): boolean {
    const buffer = this.buffers.get(ARRAY_BUFFER) ?? null;
    if (buffer === null && pointer.offset !== 0) {
      this.fail(INVALID_OPERATION, 'vertexAttribPointer without a buffer.');
      return false;
    }
    this.vertexArray.change(index, (attribute) => { Object.assign(attribute, pointer, { buffer }); });
    return true;
  }

  getVertexAttrib(index: number, name: number): unknown {
    if (name === 0x8626) {
      return this.constants.get(index) ?? new Float32Array([0, 0, 0, 1]);
    }
    const attribute = this.vertexArray.attributes[index];
    switch (name) {
      case 0x8622:
        return attribute?.isEnabled ?? false;
      case 0x8623:
        return attribute?.size ?? 4;
      case 0x8624:
        return attribute?.stride ?? 0;
      case 0x8625:
        return attribute?.type ?? 0x1406;
      case 0x886a:
        return attribute?.isNormalized ?? false;
      case 0x889f:
        return attribute?.buffer ?? null;
      case 0x88fd:
        return attribute?.isInteger ?? false;
      case 0x88fe:
        return attribute?.divisor ?? 0;
      default:
        this.fail(INVALID_ENUM, 'getVertexAttrib does not know this name.');
        return null;
    }
  }

  getVertexAttribOffset(index: number): number {
    return this.vertexArray.attributes[index]?.offset ?? 0;
  }

  /** @internal */
  setConstant(index: number, x: number, y: number, z: number, w: number): void {
    this.constants.set(index, new Float32Array([x, y, z, w]));
    const at = this.commands.start(code.vertexAttrib4f, 5);
    this.commands.ints[at] = index;
    this.commands.floats.set([x, y, z, w], at + 1);
  }

  // ---- Drawing ---------------------------------------------------------------------------------

  /**
   * Whether something can be drawn. A browser refuses this too, and OpenGL ES may end the app over it: it would read what
   * an attribute without a buffer has, from nowhere.
   *
   * @internal
   */
  canDraw(): boolean {
    if (this.program === null) {
      this.fail(INVALID_OPERATION, 'something is drawn without a program.');
      return false;
    }
    if (this.vertexArray.missing > 0) {
      this.fail(INVALID_OPERATION, 'something is drawn with an attribute that is switched on and has no buffer.');
      return false;
    }
    return true;
  }

  /** The same for what goes by a buffer of numbers. @internal */
  canDrawElements(count: number, type: number, offset: number): boolean {
    const { elements } = this.vertexArray;
    const bytes = type === 0x1401 ? 1 : type === 0x1403 ? 2 : 4;
    if (elements === null || offset < 0 || offset + count * bytes > elements.size) {
      this.fail(INVALID_OPERATION, elements === null ? 'drawElements without a buffer for them.' : 'drawElements past the end of the buffer.');
      return false;
    }
    return this.canDraw();
  }

  drawArrays(mode: number, first: number, count: number): void {
    if (this.canDraw()) {
      const at = this.commands.start(code.drawArrays, 3);
      const { ints } = this.commands;
      ints[at] = mode;
      ints[at + 1] = first;
      ints[at + 2] = count;
      this.drawn();
    }
  }

  drawElements(mode: number, count: number, type: number, offset: number): void {
    if (this.canDrawElements(count, type, offset)) {
      const at = this.commands.start(code.drawElements, 4);
      const { ints } = this.commands;
      ints[at] = mode;
      ints[at + 1] = count;
      ints[at + 2] = type;
      ints[at + 3] = offset;
      this.drawn();
    }
  }

  // ---- Framebuffers ----------------------------------------------------------------------------

  /** @internal */
  framebufferAt(target: number): WebGLFramebuffer | null {
    return target === READ_FRAMEBUFFER ? this.readFramebuffer : this.framebuffer;
  }

  /** What a command calls this part of `framebuffer`, or of the canvas for null. @internal */
  partOf(framebuffer: WebGLFramebuffer | null, place: number): number {
    return framebuffer === null ? OWN_PARTS[place] ?? place : place;
  }

  /** Note what is attached. False when there is nothing it can be attached to. @internal */
  attach(target: number, place: number, object: WebGLTexture | WebGLRenderbuffer | null, more: { readonly level?: number; readonly face?: number; readonly layer?: number } = {}): boolean {
    const framebuffer = this.framebufferAt(target);
    if (framebuffer === null) {
      this.fail(INVALID_OPERATION, 'nothing can be attached to the canvas itself.');
      return false;
    }
    if (!this.takes(object)) {
      return false;
    }
    for (const one of place === DEPTH_STENCIL_ATTACHMENT ? [DEPTH_ATTACHMENT, STENCIL_ATTACHMENT] : [place]) {
      if (object === null) {
        framebuffer.attachments.delete(one);
      } else {
        framebuffer.attachments.set(one, { object, level: more.level ?? 0, face: more.face ?? 0, layer: more.layer ?? 0 });
      }
    }
    return true;
  }

  framebufferTexture2D(target: number, place: number, side: number, texture: WebGLTexture | null, level: number): void {
    if (this.attach(target, place, texture ?? null, { level, face: side >= 0x8515 && side <= 0x851a ? side : 0 })) {
      this.commands.add(code.framebufferTexture2D, target, place, side, texture?.id ?? 0, level);
    }
  }

  framebufferRenderbuffer(target: number, place: number, _kind: number, renderbuffer: WebGLRenderbuffer | null): void {
    if (this.attach(target, place, renderbuffer ?? null)) {
      this.commands.add(code.framebufferRenderbuffer, target, place, renderbuffer?.id ?? 0);
    }
  }

  checkFramebufferStatus(target: number): number {
    // The canvas's own is always whole.
    return this.framebufferAt(target) === null ? 0x8cd5 : this.asked<number>('framebufferStatus', target) ?? 0x8cdd;
  }

  getFramebufferAttachmentParameter(target: number, place: number, name: number): unknown {
    const framebuffer = this.framebufferAt(target);
    const attachment = framebuffer?.attachments.get(place === DEPTH_STENCIL_ATTACHMENT ? DEPTH_ATTACHMENT : place);
    switch (name) {
      case 0x8cd0:
        return framebuffer === null ? 0x8218 : attachment === undefined ? 0 : attachment.object instanceof WebGLTexture ? 0x1702 : RENDERBUFFER;
      case 0x8cd1:
        return attachment?.object ?? null;
      case 0x8cd2:
        return attachment?.level ?? 0;
      case 0x8cd3:
        return attachment?.face ?? 0;
      case 0x8cd4:
        return attachment?.layer ?? 0;
      default:
        return this.asked<number>('attachment', target, this.partOf(framebuffer, place), name) ?? null;
    }
  }

  renderbufferStorage(target: number, format: number, width: number, height: number): void {
    this.commands.add(code.renderbufferStorage, target, format === DEPTH_STENCIL ? DEPTH24_STENCIL8 : format, width, height);
  }

  getRenderbufferParameter(target: number, name: number): number | null {
    return this.renderbuffer === null ? null : this.asked<number>('renderbuffer', target, name) ?? null;
  }

  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, into: ArrayBufferView | number | null, from = 0): void {
    if (typeof into === 'number') {
      if (this.bufferAt(0x88eb) === null) {
        this.fail(INVALID_OPERATION, 'readPixels to a place in a buffer, without a buffer.');
      } else {
        this.commands.add(code.readPixelsToBuffer, x, y, width, height, format, type, into);
      }
      return;
    }
    if (into === null) {
      this.fail(INVALID_VALUE, 'readPixels without an array to put them in.');
      return;
    }
    const read = this.askedBytes('pixels', x, y, width, height, format, type);
    const room = bytesOf(into, from, 0);
    if (read !== undefined && read.length > room.length) {
      this.fail(INVALID_OPERATION, 'readPixels into an array that is too small.');
    } else if (read !== undefined) {
      room.set(read);
    }
  }

  // ---- What it is like now ---------------------------------------------------------------------

  /** @internal */
  limit(name: number): number {
    return this.beginning.limits[name] ?? 0;
  }

  isEnabled(what: number): boolean {
    return this.asked<boolean[]>('booleans', what, 1)?.[0] ?? false;
  }

  /** `gl.VERSION` and the like. @internal */
  protected abstract words(name: number): string | undefined;

  getParameter(name: number): unknown {
    const words = this.words(name);
    if (words !== undefined) {
      return words;
    }
    if (this.store.has(name)) {
      const value = this.store.get(name)!;
      return name === 0x9240 || name === 0x9241 ? value !== 0 : value;
    }
    const boundTo = BUFFER_BINDINGS[name];
    if (boundTo !== undefined) {
      return this.bufferAt(boundTo);
    }
    const kind = TEXTURE_BINDINGS[name];
    if (kind !== undefined) {
      return this.textures.get(kind * 64 + this.unit) ?? null;
    }
    switch (name) {
      case 0x84e0:
        return TEXTURE0 + this.unit;
      case 0x8895:
        return this.vertexArray.elements;
      case 0x8b8d:
        return this.program;
      case 0x8ca6:
        return this.framebuffer;
      case 0x8caa:
        return this.readFramebuffer;
      case 0x8ca7:
        return this.renderbuffer;
      case 0x85b5:
        return this.vertexArray === this.ownVertexArray ? null : this.vertexArray;
      case 0x8919:
        return this.samplers[this.unit] ?? null;
      case 0x8e25:
        return this.transformFeedback;
      case 0x9240:
      case 0x9241:
        return false;
      case 0x86a3:
        return Uint32Array.from(this.compressedFormats);
      case 0xd3a:
        return Int32Array.from([this.limit(0xd3a), this.limit(0xd3a)]);
      case 0x846d:
      case 0x846e:
        return Float32Array.from([1, this.limit(name)]);
      case 0xc02:
      case 0x8825: {
        const value = this.asked<number[]>('ints', name, 1)?.[0] ?? 0;
        const isCanvas = (name === 0xc02 ? this.readFramebuffer : this.framebuffer) === null;
        return isCanvas && value === COLOR_ATTACHMENT0 ? BACK : value;
      }
      case 0xd56:
      case 0xd57: {
        // `DEPTH_BITS`, `STENCIL_BITS`. The device may draw the canvas with more than was asked for, and hides that.
        const isHidden = this.framebuffer === null && !(name === 0xd56 ? this.attributes.depth : this.attributes.stencil);
        return isHidden ? 0 : this.askedParameter(name);
      }
      default:
        return this.beginning.limits[name] ?? this.askedParameter(name);
    }
  }

  private askedParameter(name: number): unknown {
    for (const [kind, lists] of Object.entries(ASKED)) {
      for (const [count, names] of Object.entries(lists)) {
        if (names.includes(name)) {
          const values = this.asked<number[]>(kind, name, Number(count)) ?? [];
          return Number(count) === 1 || kind === 'booleans' ? (Number(count) === 1 ? values[0] : values) : kind === 'floats' ? Float32Array.from(values) : Int32Array.from(values);
        }
      }
    }
    return this.asked<number[]>('ints', name, 1)?.[0] ?? null;
  }

  getTexParameter(target: number, name: number): number | boolean | null {
    const value = this.asked<number>('texture', target, name);
    return value === undefined ? null : name === 0x912f ? value !== 0 : value;
  }

  pixelStorei(name: number, value: number | boolean): void {
    this.store.set(name, Number(value));
    if (name < 0x9240 || name > 0x9243) {
      this.commands.add(code.pixelStorei, name, Number(value));
    }
  }
}

/** The bytes of `data`, from its number `from` on, and `length` of its numbers if that is given. */
export function bytesOf(data: Memory, from = 0, length = 0): Uint8Array {
  if (!ArrayBuffer.isView(data)) {
    return new Uint8Array(data);
  }
  const each = (data as Partial<Uint8Array>).BYTES_PER_ELEMENT ?? 1;
  const start = from * each;
  return new Uint8Array(data.buffer, data.byteOffset + start, length > 0 ? length * each : Math.max(0, data.byteLength - start));
}

/** How many numbers a uniform of this type has, and of what kind: 0 with a fraction, 1 whole, 2 whole and never below zero. */
function shapeOfUniform(type: number): readonly [count: number, kind: 0 | 1 | 2] {
  switch (type) {
    case 0x1406:
      return [1, 0];
    case 0x1405:
      return [1, 2];
    case 0x8b5a:
      return [4, 0];
    case 0x8b5b:
      return [9, 0];
    case 0x8b5c:
      return [16, 0];
    case 0x8b65:
    case 0x8b67:
      return [6, 0];
    case 0x8b66:
    case 0x8b69:
      return [8, 0];
    case 0x8b68:
    case 0x8b6a:
      return [12, 0];
    default:
      if (type >= 0x8b50 && type <= 0x8b52) {
        return [type - 0x8b4e, 0];
      }
      if (type >= 0x8b53 && type <= 0x8b55) {
        return [type - 0x8b51, 1];
      }
      if (type >= 0x8b57 && type <= 0x8b59) {
        return [type - 0x8b55, 1];
      }
      if (type >= 0x8dc6 && type <= 0x8dc8) {
        return [type - 0x8dc4, 2];
      }
      return [1, 1];
  }
}

// ---- What a second version has by itself, and the first by an extension ------------------------------

export function createVertexArray(gl: WebGLContext): WebGLVertexArrayObject {
  return gl.make(new WebGLVertexArrayObject(gl), KIND.vertexArray);
}

export function bindVertexArray(gl: WebGLContext, array: WebGLVertexArrayObject | null): void {
  if (gl.takes(array)) {
    gl.vertexArray = array ?? gl.ownVertexArray;
    gl.commands.one(code.bindVertexArray, gl.vertexArray.id);
  }
}

export function deleteVertexArray(gl: WebGLContext, array: WebGLVertexArrayObject | null): void {
  if (gl.drop(array, KIND.vertexArray) && gl.vertexArray === array) {
    gl.vertexArray = gl.ownVertexArray;
    gl.commands.add(code.bindVertexArray, gl.vertexArray.id);
  }
}

export function vertexAttribDivisor(gl: WebGLContext, index: number, divisor: number): void {
  gl.vertexArray.change(index, (attribute) => { attribute.divisor = divisor; });
  gl.commands.add(code.vertexAttribDivisor, index, divisor);
}

export function drawArraysInstanced(gl: WebGLContext, mode: number, first: number, count: number, instances: number): void {
  if (gl.canDraw()) {
    gl.commands.add(code.drawArraysInstanced, mode, first, count, instances);
    gl.drawn();
  }
}

export function drawElementsInstanced(gl: WebGLContext, mode: number, count: number, type: number, offset: number, instances: number): void {
  if (gl.canDrawElements(count, type, offset)) {
    gl.commands.add(code.drawElementsInstanced, mode, count, type, offset, instances);
    gl.drawn();
  }
}

export function drawBuffers(gl: WebGLContext, places: readonly number[]): void {
  gl.commands.add(code.drawBuffers, places.length, ...places.map((place) => gl.partOf(gl.framebuffer, place)));
}

// ---- The functions that only write down what they are given --------------------------------------------

type Method = (this: WebGLContext, ...values: never[]) => void;

/** One for the command of that name. `draws` for one that changes what is on the canvas. */
export function writes(name: string, draws = false): Method {
  const number = numberOf(name);
  const shape = SHAPES.get(name)!;
  const count = shape.length;
  const isWhole = !shape.includes('f');
  const places = [...shape].map((kind) => kind === 'f');
  if (isWhole && count === 1 && !draws) {
    // `enable`, `depthMask` and their like, which a scene calls again and again.
    return function write(this: WebGLContext, value: number) {
      this.commands.one(number, value);
    } as Method;
  }
  return function write(this: WebGLContext, ...values: number[]) {
    const at = this.commands.start(number, count);
    const { ints, floats } = this.commands;
    for (let index = 0; index < count; index++) {
      if (isWhole || !places[index]) {
        ints[at + index] = Number(values[index]);
      } else {
        floats[at + index] = values[index]!;
      }
    }
    if (draws) {
      this.drawn();
    }
  } as Method;
}

/** `uniform3f` and its like: `size` numbers in one uniform. */
export function uniformOf(size: number, kind: 'uniformFloats' | 'uniformInts' | 'uniformUints'): Method {
  const number = code[kind];
  return function uniform(this: WebGLContext, location: WebGLUniformLocation | null, x: number, y: number, z: number, w: number) {
    if (location === null || location === undefined) {
      return;
    }
    const at = this.commands.start(number, 3 + size);
    const { ints, floats } = this.commands;
    ints[at] = location.at;
    ints[at + 1] = size;
    ints[at + 2] = 1;
    const into = kind === 'uniformFloats' ? floats : ints;
    into[at + 3] = x;
    if (size > 1) {
      into[at + 4] = y;
    }
    if (size > 2) {
      into[at + 5] = z;
    }
    if (size > 3) {
      into[at + 6] = w;
    }
  } as Method;
}

/** Put `values` in the words from `at` on, those from `from`, and `length` of them if that is given. */
function put(into: Float32Array | Int32Array, at: number, values: Numbers, from: number, length: number): void {
  if (from === 0 && length === values.length) {
    into.set(values, at);
  } else {
    for (let index = 0; index < length; index++) {
      into[at + index] = values[from + index]!;
    }
  }
}

/** `uniform3fv`: an array of uniforms, or one of them given as a list. */
export function uniformsOf(size: number, kind: 'uniformFloats' | 'uniformInts' | 'uniformUints'): Method {
  const number = code[kind];
  return function uniforms(this: WebGLContext, location: WebGLUniformLocation | null, values: Numbers, from = 0, length = 0) {
    if (location === null || location === undefined) {
      return;
    }
    const used = length > 0 ? length : values.length - from;
    if (used < size || used % size !== 0) {
      this.fail(INVALID_VALUE, `a uniform takes ${size} numbers, or several times that, and was given ${used}.`);
      return;
    }
    const at = this.commands.start(number, 3 + used);
    const { ints, floats } = this.commands;
    ints[at] = location.at;
    ints[at + 1] = size;
    ints[at + 2] = used / size;
    put(kind === 'uniformFloats' ? floats : ints, at + 3, values, from, used);
  } as unknown as Method;
}

/** `uniformMatrix4fv`, `uniformMatrix2x3fv`. */
export function matrixOf(columns: number, rows: number): Method {
  const size = columns * rows;
  return function matrix(this: WebGLContext, location: WebGLUniformLocation | null, isTransposed: boolean, values: Numbers, from = 0, length = 0) {
    if (location === null || location === undefined) {
      return;
    }
    const used = length > 0 ? length : values.length - from;
    if (used < size || used % size !== 0) {
      this.fail(INVALID_VALUE, `this matrix takes ${size} numbers, or several times that, and was given ${used}.`);
      return;
    }
    const at = this.commands.start(code.uniformMatrix, 5 + used);
    const { ints, floats } = this.commands;
    ints[at] = location.at;
    ints[at + 1] = columns;
    ints[at + 2] = rows;
    ints[at + 3] = used / size;
    ints[at + 4] = isTransposed ? 1 : 0;
    put(floats, at + 5, values, from, used);
  } as unknown as Method;
}

/** Give a class these functions, by their names, as if they were written in it. */
export function addMethods(to: { readonly prototype: object }, methods: Readonly<Record<string, unknown>>): void {
  for (const [name, value] of Object.entries(methods)) {
    Object.defineProperty(to.prototype, name, { value, writable: true, configurable: true });
  }
}

addMethods(WebGLContext, {
  ...Object.fromEntries([
    'blendColor', 'blendEquation', 'blendEquationSeparate', 'blendFunc', 'blendFuncSeparate', 'clearColor', 'clearDepth', 'clearStencil',
    'colorMask', 'cullFace', 'depthFunc', 'depthMask', 'depthRange', 'disable', 'enable', 'finish', 'flush', 'frontFace', 'generateMipmap', 'hint',
    'lineWidth', 'polygonOffset', 'sampleCoverage', 'scissor', 'stencilFunc', 'stencilFuncSeparate', 'stencilMask', 'stencilMaskSeparate',
    'stencilOp', 'stencilOpSeparate', 'texParameterf', 'texParameteri', 'viewport', 'copyTexImage2D', 'copyTexSubImage2D',
  ].map((name) => [name, writes(name)])),
  clear: writes('clear', true),
  ...Object.fromEntries([1, 2, 3, 4].flatMap((size) => [
    [`uniform${size}f`, uniformOf(size, 'uniformFloats')],
    [`uniform${size}i`, uniformOf(size, 'uniformInts')],
    [`uniform${size}fv`, uniformsOf(size, 'uniformFloats')],
    [`uniform${size}iv`, uniformsOf(size, 'uniformInts')],
    [`vertexAttrib${size}f`, function attribute(this: WebGLContext, index: number, x: number, y = 0, z = 0, w = 1) {
      this.setConstant(index, x, size > 1 ? y : 0, size > 2 ? z : 0, size > 3 ? w : 1);
    }],
    [`vertexAttrib${size}fv`, function attribute(this: WebGLContext, index: number, values: Numbers) {
      this.setConstant(index, values[0]!, size > 1 ? values[1]! : 0, size > 2 ? values[2]! : 0, size > 3 ? values[3]! : 1);
    }],
  ])),
  uniformMatrix2fv: matrixOf(2, 2),
  uniformMatrix3fv: matrixOf(3, 3),
  uniformMatrix4fv: matrixOf(4, 4),
});

export { ARRAY_BUFFER, FRAMEBUFFER, READ_FRAMEBUFFER };

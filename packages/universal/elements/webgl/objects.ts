/**
 * What a WebGL context makes for an app: buffers, textures, programs. The device has the thing itself, by the number the
 * page gave it (`device.ts`). The page keeps what WebGL can answer without asking: what is bound where, how large a buffer is.
 */
import { markHandle } from '@auwla/runtime/client';

/** The kinds, by the numbers that go with the command `create`. */
export const KIND = {
  buffer: 0, framebuffer: 1, program: 2, renderbuffer: 3, shader: 4, texture: 5, query: 6, sampler: 7, transformFeedback: 8, vertexArray: 9, sync: 10,
} as const;

let lastId = 0;

/** One of them. Never the same number twice, whatever context it is of: a number of another context's means nothing there. */
export class WebGLObject {
  /** @internal */
  readonly id = ++lastId;
  /** @internal */
  isDeleted = false;
  /** Whether it was bound once, which is when WebGL begins to call it one: `gl.isBuffer(buffer)`. @internal */
  isKnown = false;

  constructor(/** @internal */ readonly owner: object) {
    markHandle(this);
  }
}

export class WebGLBuffer extends WebGLObject {
  /** @internal */
  size = 0;
  /** @internal */
  usage = 0x88e4;
}

/** What is attached to a framebuffer in one place. */
export interface Attachment {
  readonly object: WebGLTexture | WebGLRenderbuffer;
  readonly level: number;
  readonly face: number;
  readonly layer: number;
}

export class WebGLFramebuffer extends WebGLObject {
  /** @internal */
  readonly attachments = new Map<number, Attachment>();
}

export class WebGLRenderbuffer extends WebGLObject {}

export class WebGLTexture extends WebGLObject {}

export class WebGLSampler extends WebGLObject {}

export class WebGLQuery extends WebGLObject {}

export class WebGLSync extends WebGLObject {
  /** @internal */
  isSignaled = false;
}

export class WebGLTransformFeedback extends WebGLObject {
  /** The buffers bound to it, by their places. @internal */
  readonly buffers = new Map<number, BoundRange>();
}

/** A buffer bound to a numbered place, `bindBufferRange`. */
export interface BoundRange {
  readonly buffer: WebGLBuffer | null;
  readonly offset: number;
  readonly size: number;
}

/** What the device says of a shader after `compileShader`. */
export interface Compiled {
  readonly compiled: boolean;
  readonly log: string;
}

export class WebGLShader extends WebGLObject {
  /** @internal */
  source = '';
  /** Undefined until it has been asked for. @internal */
  result: Compiled | undefined;

  constructor(owner: object, /** @internal */ readonly type: number) {
    super(owner);
  }
}

/** One uniform: its name, its type, how many there are, where each is, and its place in the buffer of its block. */
export type UniformInfo = readonly [name: string, type: number, size: number, places: readonly number[], block: number, offset: number, arrayStride: number, matrixStride: number, isRowMajor: number];
/** A block of uniforms: its name, how many bytes it takes, which stages use it, and the uniforms in it. */
export type BlockInfo = readonly [name: string, size: number, inVertex: number, inFragment: number, uniforms: readonly number[]];

/** What the device says of a program after `linkProgram`: everything at once, for an app asks for most of it. */
export interface Linked {
  readonly linked: boolean;
  readonly log: string;
  readonly uniforms: readonly UniformInfo[];
  readonly attributes: readonly (readonly [name: string, type: number, size: number, place: number])[];
  readonly blocks: readonly BlockInfo[];
  readonly varyings: readonly (readonly [name: string, type: number, size: number])[];
}

/** Where one uniform is, by its name as an app writes it: `lights[2].color`. */
export interface UniformPlace {
  readonly at: number;
  readonly type: number;
}

export class WebGLProgram extends WebGLObject {
  /** @internal */
  readonly shaders = new Set<WebGLShader>();
  /** Undefined until it has been asked for after a link. @internal */
  linked: Linked | undefined;
  /** @internal */
  isLinkAsked = false;
  /** The buffer each block reads, by the block's place. @internal */
  readonly blockBindings = new Map<number, number>();
  /** @internal */
  varyingsMode = 0x8c8c;
  private places: Map<string, UniformPlace> | undefined;

  /** Forget what was known, as it is linked anew. @internal */
  linkedAnew(): void {
    this.linked = undefined;
    this.places = undefined;
    this.isLinkAsked = true;
    this.blockBindings.clear();
  }

  /** @internal */
  placeOf(name: string): UniformPlace | undefined {
    if (this.places === undefined) {
      this.places = new Map();
      for (const [full, type, , places] of this.linked?.uniforms ?? []) {
        // OpenGL names an array by its first one, `lights[0]`, and WebGL takes it without that too.
        const base = full.endsWith('[0]') ? full.slice(0, -3) : undefined;
        places.forEach((at, index) => {
          if (at >= 0) {
            this.places!.set(base === undefined ? full : `${base}[${index}]`, { at, type });
          }
        });
        if (base !== undefined && (places[0] ?? -1) >= 0) {
          this.places.set(base, { at: places[0]!, type });
        }
      }
    }
    return this.places.get(name);
  }
}

export class WebGLUniformLocation {
  /** @internal */
  readonly at: number;
  /** @internal */
  readonly type: number;

  constructor({ at, type }: UniformPlace) {
    markHandle(this);
    this.at = at;
    this.type = type;
  }
}

/** One attribute of a vertex array: `vertexAttribPointer`. */
export interface Attribute {
  isEnabled: boolean;
  buffer: WebGLBuffer | null;
  size: number;
  type: number;
  isNormalized: boolean;
  stride: number;
  offset: number;
  divisor: number;
  isInteger: boolean;
}

export class WebGLVertexArrayObject extends WebGLObject {
  /** @internal */
  elements: WebGLBuffer | null = null;
  /** @internal */
  readonly attributes: Attribute[] = [];
  /** How many attributes are switched on without a buffer. Drawing then would read memory that is no one's. @internal */
  missing = 0;

  /** The attribute `index`, for `change` to change. @internal */
  change(index: number, change: (attribute: Attribute) => void): void {
    const attribute = this.attributes[index] ??= { isEnabled: false, buffer: null, size: 4, type: 0x1406, isNormalized: false, stride: 0, offset: 0, divisor: 0, isInteger: false };
    const wasMissing = attribute.isEnabled && attribute.buffer === null;
    change(attribute);
    const isMissing = attribute.isEnabled && attribute.buffer === null;
    this.missing += Number(isMissing) - Number(wasMissing);
  }
}

/** `getActiveUniform()` and its like. */
export class WebGLActiveInfo {
  constructor(readonly name: string, readonly type: number, readonly size: number) {}
}

export class WebGLShaderPrecisionFormat {
  constructor(readonly rangeMin: number, readonly rangeMax: number, readonly precision: number) {}
}

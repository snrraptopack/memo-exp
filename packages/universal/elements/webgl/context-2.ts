/**
 * The two contexts an app can have: `getContext('webgl')`, and `getContext('webgl2')` with what the second version adds.
 *
 * https://registry.khronos.org/webgl/specs/latest/2.0/
 */
import { numberOf } from './commands';
import { addConstants } from './constants';
import {
  addMethods, ARRAY_BUFFER, BACK, bindVertexArray, bytesOf, COLOR_ATTACHMENT0, createVertexArray, deleteVertexArray, drawArraysInstanced, drawBuffers,
  drawElementsInstanced, INVALID_ENUM, INVALID_OPERATION, matrixOf, uniformOf, uniformsOf, vertexAttribDivisor, WebGLContext, writes, type Numbers,
} from './context';
import {
  KIND, WebGLActiveInfo, WebGLQuery, WebGLSampler, WebGLSync, WebGLTransformFeedback, WebGLVertexArrayObject,
  type BoundRange, type WebGLBuffer, type WebGLProgram, type WebGLTexture,
} from './objects';
import { DEEP_UPLOADS } from './uploads';

const [UNIFORM_BUFFER, TRANSFORM_FEEDBACK_BUFFER] = [0x8a11, 0x8c8e];
const INVALID_INDEX = 0xffff_ffff;

/** The words that name the first version and the second. */
const WORDS: Readonly<Record<1 | 2, Readonly<Record<number, string>>>> = {
  1: { 0x1f02: 'WebGL 1.0 (OpenGL ES 2.0 Auwla)', 0x8b8c: 'WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Auwla)' },
  2: { 0x1f02: 'WebGL 2.0 (OpenGL ES 3.0 Auwla)', 0x8b8c: 'WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Auwla)' },
};

function wordsOf(gl: WebGLContext, name: number): string | undefined {
  switch (name) {
    case 0x1f00:
      return 'Auwla';
    case 0x1f01:
      return 'Auwla WebGL';
    case 0x9245:
      return gl.beginning.vendor;
    case 0x9246:
      return gl.beginning.renderer;
    default:
      return WORDS[gl.isWebGL2 ? 2 : 1][name];
  }
}

export class WebGLRenderingContext extends WebGLContext {
  readonly isWebGL2 = false;

  protected words(name: number): string | undefined {
    return wordsOf(this, name);
  }
}

addConstants(WebGLRenderingContext, false);

const code = {
  bindBufferBase: numberOf('bindBufferBase'), bindBufferRange: numberOf('bindBufferRange'), bindSampler: numberOf('bindSampler'),
  bindTransformFeedback: numberOf('bindTransformFeedback'), beginQuery: numberOf('beginQuery'), endQuery: numberOf('endQuery'),
  clearBufferfv: numberOf('clearBufferfv'), clearBufferiv: numberOf('clearBufferiv'), clearBufferuiv: numberOf('clearBufferuiv'),
  drawRangeElements: numberOf('drawRangeElements'), fenceSync: numberOf('fenceSync'), framebufferTextureLayer: numberOf('framebufferTextureLayer'),
  invalidateFramebuffer: numberOf('invalidateFramebuffer'), invalidateSubFramebuffer: numberOf('invalidateSubFramebuffer'),
  readBuffer: numberOf('readBuffer'), samplerParameterf: numberOf('samplerParameterf'), samplerParameteri: numberOf('samplerParameteri'),
  transformFeedbackVaryings: numberOf('transformFeedbackVaryings'), uniformBlockBinding: numberOf('uniformBlockBinding'),
  vertexAttribI4i: numberOf('vertexAttribI4i'), vertexAttribI4ui: numberOf('vertexAttribI4ui'), vertexAttribIPointer: numberOf('vertexAttribIPointer'),
};

/** What the canvas itself calls its parts, as the framebuffer it is to the device calls them. */
const OWN_PARTS: Readonly<Record<number, number>> = { 0x1800: COLOR_ATTACHMENT0, 0x1801: 0x8d00, 0x1802: 0x8d20 };

export class WebGL2RenderingContext extends WebGLContext {
  readonly isWebGL2 = true;
  private readonly uniformBuffers = new Map<number, BoundRange>();
  private readonly feedbackBuffers = new Map<number, BoundRange>();
  private readonly queries = new Map<number, WebGLQuery>();

  protected words(name: number): string | undefined {
    return wordsOf(this, name);
  }

  // ---- Buffers ---------------------------------------------------------------------------------

  bindBufferBase(target: number, index: number, buffer: WebGLBuffer | null): void {
    if (this.takes(buffer)) {
      this.note(target, index, { buffer: buffer ?? null, offset: 0, size: 0 });
      this.commands.add(code.bindBufferBase, target, index, buffer?.id ?? 0);
    }
  }

  bindBufferRange(target: number, index: number, buffer: WebGLBuffer | null, offset: number, size: number): void {
    if (this.takes(buffer)) {
      this.note(target, index, { buffer: buffer ?? null, offset, size });
      this.commands.add(code.bindBufferRange, target, index, buffer?.id ?? 0, offset, size);
    }
  }

  private rangesOf(target: number): Map<number, BoundRange> {
    return target === UNIFORM_BUFFER ? this.uniformBuffers : this.transformFeedback?.buffers ?? this.feedbackBuffers;
  }

  private note(target: number, index: number, range: BoundRange): void {
    this.rangesOf(target).set(index, range);
    this.buffers.set(target, range.buffer);
  }

  getIndexedParameter(name: number, index: number): unknown {
    const range = this.rangesOf(name >= 0x8a28 && name <= 0x8a2a ? UNIFORM_BUFFER : TRANSFORM_FEEDBACK_BUFFER).get(index);
    switch (name) {
      case 0x8a28:
      case 0x8c8f:
        return range?.buffer ?? null;
      case 0x8a29:
      case 0x8c84:
        return range?.offset ?? 0;
      case 0x8a2a:
      case 0x8c85:
        return range?.size ?? 0;
      default:
        this.fail(INVALID_ENUM, 'getIndexedParameter does not know this name.');
        return null;
    }
  }

  getBufferSubData(target: number, offset: number, into: ArrayBufferView, from = 0, length = 0): void {
    const room = bytesOf(into, from, length);
    const buffer = this.bufferAt(target);
    if (buffer === null || offset + room.length > buffer.size) {
      this.fail(INVALID_OPERATION, buffer === null ? 'getBufferSubData without a buffer.' : 'getBufferSubData past the end of the buffer.');
      return;
    }
    const read = this.askedBytes('buffer', target, offset, room.length);
    if (read !== undefined) {
      room.set(read);
    }
  }

  // ---- Attributes ------------------------------------------------------------------------------

  vertexAttribIPointer(index: number, size: number, type: number, stride: number, offset: number): void {
    if (this.pointed(index, { size, type, isNormalized: false, stride, offset, isInteger: true })) {
      this.commands.add(code.vertexAttribIPointer, index, size, type, stride, offset);
    }
  }

  vertexAttribI4i(index: number, x: number, y: number, z: number, w: number): void {
    this.constants.set(index, new Int32Array([x, y, z, w]));
    this.commands.add(code.vertexAttribI4i, index, x, y, z, w);
  }

  vertexAttribI4iv(index: number, values: Numbers): void {
    this.vertexAttribI4i(index, values[0]!, values[1]!, values[2]!, values[3]!);
  }

  vertexAttribI4ui(index: number, x: number, y: number, z: number, w: number): void {
    this.constants.set(index, new Uint32Array([x, y, z, w]));
    this.commands.add(code.vertexAttribI4ui, index, x, y, z, w);
  }

  vertexAttribI4uiv(index: number, values: Numbers): void {
    this.vertexAttribI4ui(index, values[0]!, values[1]!, values[2]!, values[3]!);
  }

  vertexAttribDivisor(index: number, divisor: number): void {
    vertexAttribDivisor(this, index, divisor);
  }

  createVertexArray(): WebGLVertexArrayObject {
    return createVertexArray(this);
  }

  deleteVertexArray(array: WebGLVertexArrayObject | null): void {
    deleteVertexArray(this, array);
  }

  bindVertexArray(array: WebGLVertexArrayObject | null): void {
    bindVertexArray(this, array);
  }

  isVertexArray(array: unknown): boolean {
    return this.is(array, WebGLVertexArrayObject);
  }

  // ---- Drawing ---------------------------------------------------------------------------------

  drawArraysInstanced(mode: number, first: number, count: number, instances: number): void {
    drawArraysInstanced(this, mode, first, count, instances);
  }

  drawElementsInstanced(mode: number, count: number, type: number, offset: number, instances: number): void {
    drawElementsInstanced(this, mode, count, type, offset, instances);
  }

  drawRangeElements(mode: number, start: number, end: number, count: number, type: number, offset: number): void {
    if (this.canDrawElements(count, type, offset)) {
      this.commands.add(code.drawRangeElements, mode, start, end, count, type, offset);
      this.drawn();
    }
  }

  drawBuffers(places: readonly number[]): void {
    drawBuffers(this, places);
  }

  readBuffer(place: number): void {
    this.commands.add(code.readBuffer, place === BACK ? COLOR_ATTACHMENT0 : place);
  }

  clearBufferfv(part: number, index: number, values: Numbers, from = 0): void {
    const at = this.commands.start(code.clearBufferfv, 6);
    this.commands.ints.set([part, index], at);
    this.commands.floats.set([0, 1, 2, 3].map((place) => values[from + place] ?? 0), at + 2);
    this.drawn();
  }

  clearBufferiv(part: number, index: number, values: Numbers, from = 0): void {
    this.commands.add(code.clearBufferiv, part, index, ...[0, 1, 2, 3].map((place) => values[from + place] ?? 0));
    this.drawn();
  }

  clearBufferuiv(part: number, index: number, values: Numbers, from = 0): void {
    this.commands.add(code.clearBufferuiv, part, index, ...[0, 1, 2, 3].map((place) => values[from + place] ?? 0));
    this.drawn();
  }

  // ---- Framebuffers ----------------------------------------------------------------------------

  framebufferTextureLayer(target: number, place: number, texture: WebGLTexture | null, level: number, layer: number): void {
    if (this.attach(target, place, texture ?? null, { level, layer })) {
      this.commands.add(code.framebufferTextureLayer, target, place, texture?.id ?? 0, level, layer);
    }
  }

  private partsOf(target: number, places: readonly number[]): number[] {
    return this.framebufferAt(target) === null ? places.map((place) => OWN_PARTS[place] ?? place) : [...places];
  }

  invalidateFramebuffer(target: number, places: readonly number[]): void {
    this.commands.add(code.invalidateFramebuffer, target, places.length, ...this.partsOf(target, places));
  }

  invalidateSubFramebuffer(target: number, places: readonly number[], x: number, y: number, width: number, height: number): void {
    this.commands.add(code.invalidateSubFramebuffer, target, x, y, width, height, places.length, ...this.partsOf(target, places));
  }

  getInternalformatParameter(target: number, format: number, name: number): Int32Array | null {
    if (name !== 0x80a9) {
      this.fail(INVALID_ENUM, 'getInternalformatParameter knows only SAMPLES.');
      return null;
    }
    return Int32Array.from(this.asked<number[]>('samples', target, format) ?? []);
  }

  // ---- Programs --------------------------------------------------------------------------------

  override getProgramParameter(program: WebGLProgram, name: number): number | boolean | null {
    switch (name) {
      case 0x8a36:
        return this.linkedOf(program).blocks.length;
      case 0x8c83:
        return this.linkedOf(program).varyings.length;
      case 0x8c7f:
        return program.varyingsMode;
      default:
        return super.getProgramParameter(program, name);
    }
  }

  getFragDataLocation(program: WebGLProgram, name: string): number {
    return this.askedOf<number>('fragment', program.id, name) ?? -1;
  }

  getUniformIndices(program: WebGLProgram, names: readonly string[]): number[] {
    const { uniforms } = this.linkedOf(program);
    return names.map((name) => {
      const index = uniforms.findIndex(([other]) => other === name || other === `${name}[0]`);
      return index === -1 ? INVALID_INDEX : index;
    });
  }

  getActiveUniforms(program: WebGLProgram, indices: readonly number[], name: number): unknown[] | null {
    const { uniforms } = this.linkedOf(program);
    const place = { 0x8a37: 1, 0x8a38: 2, 0x8a3a: 4, 0x8a3b: 5, 0x8a3c: 6, 0x8a3d: 7, 0x8a3e: 8 }[name];
    if (place === undefined || indices.some((index) => uniforms[index] === undefined)) {
      this.fail(INVALID_ENUM, 'getActiveUniforms does not know this name, or one of the uniforms.');
      return null;
    }
    return indices.map((index) => uniforms[index]![place]);
  }

  getUniformBlockIndex(program: WebGLProgram, name: string): number {
    const index = this.linkedOf(program).blocks.findIndex(([other]) => other === name);
    return index === -1 ? INVALID_INDEX : index;
  }

  getActiveUniformBlockName(program: WebGLProgram, index: number): string | null {
    return this.linkedOf(program).blocks[index]?.[0] ?? null;
  }

  getActiveUniformBlockParameter(program: WebGLProgram, index: number, name: number): unknown {
    const [, size, inVertex, inFragment, uniforms] = this.linkedOf(program).blocks[index] ?? [];
    switch (name) {
      case 0x8a3f:
        return program.blockBindings.get(index) ?? 0;
      case 0x8a40:
        return size ?? null;
      case 0x8a42:
        return uniforms?.length ?? null;
      case 0x8a43:
        return Uint32Array.from(uniforms ?? []);
      case 0x8a44:
        return inVertex !== 0;
      case 0x8a46:
        return inFragment !== 0;
      default:
        this.fail(INVALID_ENUM, 'getActiveUniformBlockParameter does not know this name.');
        return null;
    }
  }

  uniformBlockBinding(program: WebGLProgram, index: number, binding: number): void {
    if (this.takes(program)) {
      program.blockBindings.set(index, binding);
      this.commands.add(code.uniformBlockBinding, program.id, index, binding);
    }
  }

  // ---- Samplers --------------------------------------------------------------------------------

  createSampler(): WebGLSampler {
    return this.make(new WebGLSampler(this), KIND.sampler);
  }

  deleteSampler(sampler: WebGLSampler | null): void {
    if (this.drop(sampler, KIND.sampler)) {
      this.samplers.forEach((bound, unit) => {
        if (bound === sampler) {
          this.samplers[unit] = null;
        }
      });
    }
  }

  isSampler(sampler: unknown): boolean {
    return this.is(sampler, WebGLSampler);
  }

  bindSampler(unit: number, sampler: WebGLSampler | null): void {
    if (this.takes(sampler)) {
      this.samplers[unit] = sampler ?? null;
      this.commands.add(code.bindSampler, unit, sampler?.id ?? 0);
    }
  }

  samplerParameteri(sampler: WebGLSampler, name: number, value: number): void {
    if (this.takes(sampler)) {
      this.commands.add(code.samplerParameteri, sampler.id, name, value);
    }
  }

  samplerParameterf(sampler: WebGLSampler, name: number, value: number): void {
    if (this.takes(sampler)) {
      const at = this.commands.start(code.samplerParameterf, 3);
      this.commands.ints.set([sampler.id, name], at);
      this.commands.floats[at + 2] = value;
    }
  }

  getSamplerParameter(sampler: WebGLSampler, name: number): number | null {
    return this.asked<number>('sampler', sampler.id, name) ?? null;
  }

  // ---- Questions to the chip -------------------------------------------------------------------

  createQuery(): WebGLQuery {
    return this.make(new WebGLQuery(this), KIND.query);
  }

  deleteQuery(query: WebGLQuery | null): void {
    this.drop(query, KIND.query);
  }

  isQuery(query: unknown): boolean {
    return this.is(query, WebGLQuery);
  }

  beginQuery(target: number, query: WebGLQuery): void {
    if (this.takes(query)) {
      this.queries.set(target, query);
      this.commands.add(code.beginQuery, target, query.id);
    }
  }

  endQuery(target: number): void {
    this.queries.delete(target);
    this.commands.add(code.endQuery, target);
  }

  getQuery(target: number, name: number): WebGLQuery | null {
    return name === 0x8865 ? this.queries.get(target) ?? null : null;
  }

  getQueryParameter(query: WebGLQuery, name: number): number | boolean | null {
    const value = this.asked<number>('query', query.id, name);
    return value === undefined ? null : name === 0x8867 ? value !== 0 : value;
  }

  // ---- What the chip has come to ---------------------------------------------------------------

  fenceSync(_condition: number, _flags: number): WebGLSync {
    const sync = new WebGLSync(this);
    sync.isKnown = true;
    this.commands.add(code.fenceSync, sync.id);
    return sync;
  }

  deleteSync(sync: WebGLSync | null): void {
    this.drop(sync, KIND.sync);
  }

  isSync(sync: unknown): boolean {
    return this.is(sync, WebGLSync);
  }

  clientWaitSync(sync: WebGLSync, _flags: number, timeout: number): number {
    if (sync.isSignaled) {
      return 0x911a;
    }
    const said = this.asked<number>('wait', sync.id, timeout) ?? 0x911d;
    sync.isSignaled = said === 0x911a || said === 0x911c;
    return said;
  }

  /** The device does everything in order, so what comes after waits already. */
  waitSync(): void {}

  getSyncParameter(sync: WebGLSync, name: number): number | null {
    switch (name) {
      case 0x9112:
        return 0x9116;
      case 0x9113:
        return 0x9117;
      case 0x9114:
        this.clientWaitSync(sync, 0, 0);
        return sync.isSignaled ? 0x9119 : 0x9118;
      case 0x9115:
        return 0;
      default:
        return null;
    }
  }

  // ---- What a vertex shader writes back --------------------------------------------------------

  createTransformFeedback(): WebGLTransformFeedback {
    return this.make(new WebGLTransformFeedback(this), KIND.transformFeedback);
  }

  deleteTransformFeedback(feedback: WebGLTransformFeedback | null): void {
    if (this.drop(feedback, KIND.transformFeedback) && this.transformFeedback === feedback) {
      this.transformFeedback = null;
    }
  }

  isTransformFeedback(feedback: unknown): boolean {
    return this.is(feedback, WebGLTransformFeedback);
  }

  bindTransformFeedback(_target: number, feedback: WebGLTransformFeedback | null): void {
    if (this.takes(feedback)) {
      this.transformFeedback = feedback ?? null;
      this.commands.add(code.bindTransformFeedback, feedback?.id ?? 0);
    }
  }

  transformFeedbackVaryings(program: WebGLProgram, names: readonly string[], mode: number): void {
    if (this.takes(program)) {
      program.varyingsMode = mode;
      this.commands.add(code.transformFeedbackVaryings, program.id, mode, names.length, ...names.map((name) => this.commands.text(name)));
    }
  }

  getTransformFeedbackVarying(program: WebGLProgram, index: number): WebGLActiveInfo | null {
    const [name, type, size] = this.linkedOf(program).varyings[index] ?? [];
    return name === undefined ? null : new WebGLActiveInfo(name, type!, size!);
  }
}

addMethods(WebGL2RenderingContext, {
  ...DEEP_UPLOADS,
  ...Object.fromEntries([
    'copyBufferSubData', 'beginTransformFeedback', 'endTransformFeedback', 'pauseTransformFeedback', 'resumeTransformFeedback', 'texStorage2D',
    'texStorage3D', 'copyTexSubImage3D', 'renderbufferStorageMultisample',
  ].map((name) => [name, writes(name)])),
  blitFramebuffer: writes('blitFramebuffer', true),
  clearBufferfi: writes('clearBufferfi', true),
  ...Object.fromEntries([1, 2, 3, 4].flatMap((size) => [
    [`uniform${size}ui`, uniformOf(size, 'uniformUints')],
    [`uniform${size}uiv`, uniformsOf(size, 'uniformUints')],
  ])),
  ...Object.fromEntries([[2, 3], [2, 4], [3, 2], [3, 4], [4, 2], [4, 3]].map(([columns, rows]) => [`uniformMatrix${columns}x${rows}fv`, matrixOf(columns!, rows!)])),
});

addConstants(WebGL2RenderingContext, true);

export { ARRAY_BUFFER };

/**
 * WebGL (`elements/webgl/`) as an app uses it: what a player on the phone is told, when, and what is refused before that.
 * What the commands do is seen on a device, and `tests/webgl-players.test.ts` compares each player with the list of them.
 */
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { SHAPES } from '../../elements/webgl/commands';

/** One call of the element, with its commands as words: `['clear', 16384]`. */
interface Told {
  readonly ask: string;
  readonly isFrame: boolean;
  readonly commands: readonly (readonly [name: string, ...values: number[]])[];
  readonly texts: readonly string[];
}

let told: Told[] = [];
/** What the phone answers, by the question. */
let answers: Record<string, object> = {};

const LIMITS = { 0xd33: 4096, 0x8869: 16, 0x8b4d: 32, 0x8872: 16 };
const BEGINNING = { limits: LIMITS, precisions: {}, extensions: ['GL_EXT_color_buffer_float'], vendor: 'V', renderer: 'R' };
const json = (value: unknown) => ({ json: JSON.stringify(value) });

/** The commands in a text that has a byte in the low bits of each character. */
function commandsIn(text: string): Told['commands'] {
  const ints = new Int32Array(Uint8Array.from(text, (character) => character.charCodeAt(0)).buffer);
  const floats = new Float32Array(ints.buffer);
  const names = [...SHAPES];
  const commands: [string, ...number[]][] = [];
  for (let at = 0; at < ints.length; at += 2 + ints[at + 1]!) {
    const [name, shape] = names[ints[at]!]!;
    const values = Array.from({ length: ints[at + 1]! }, (_, index) => (shape[index] === 'f' ? floats : ints)[at + 2 + index]!);
    commands.push([name, ...values]);
  }
  return commands;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const fakeElement = (tag: string) => ({ tag, attributes: {}, styles: '' });

function stubPage(platform: string): void {
  stubGlobal('__MAIN_THREAD__', true);
  stubGlobal('SystemInfo', { platform });
  stubGlobal('__CreateElement', fakeElement);
  stubGlobal('__CreateView', () => fakeElement('view'));
  stubGlobal('__GetElementUniqueID', () => 1);
  for (const name of ['__SetInlineStyles', '__SetClasses', '__AppendElement', '__RemoveElement', '__AddEventListener', '__SetAttribute']) {
    stubGlobal(name, () => {});
  }
  stubGlobal('__InvokeUIMethod', (_element: unknown, method: string, value: Record<string, unknown>, answer: (result: object) => void) => {
    if (method !== 'auwlaGl') {
      answer({ code: 1 });
      return;
    }
    const { ask, isFrame, commands, texts } = value as { ask: string; isFrame: boolean; commands: string; texts: string[] };
    // Lynx ends a text at its first zero.
    expect(commands).not.toContain('\0');
    told.push({ ask, isFrame, commands: commandsIn(commands), texts });
    answer({ code: 0, data: ask === 'begin' ? json(BEGINNING) : answers[ask] ?? {} });
  });
}

stubPage('Android');
const { NativeNode } = await import('../../lynx/tree/native-tree');
const { flushPage } = await import('../../lynx/tree/flush');
const { attachPage } = await import('../../lynx/tree/attached-page');
await import('../../elements/webgl/webgl');

let warned: string[] = [];
beforeEach(() => {
  told = [];
  answers = {};
  warned = [];
  stubPage('Android');
  spyOn(console, 'warn').mockImplementation((text: string) => { warned.push(text); });
  attachPage({ element: fakeElement('page') } as never);
});
afterEach(() => {
  mock.restore();
  unstubAllGlobals();
});

function canvasOf(width = 40, height = 30) {
  const node = NativeNode.element('canvas', 0) as unknown as HTMLCanvasElement;
  node.width = width;
  node.height = height;
  return node;
}

/** A context after its beginning, with nothing left to be told. */
function begun<Kind extends 'webgl' | 'webgl2' = 'webgl2'>(kind = 'webgl2' as Kind) {
  const gl = canvasOf().getContext(kind) as Kind extends 'webgl' ? WebGLRenderingContext : WebGL2RenderingContext;
  flushPage();
  told = [];
  return gl;
}

/** All that was told since, one after the other. */
const commands = () => told.flatMap((each) => each.commands);

it('tells the phone everything of a flush at once, as a frame when something was drawn', () => {
  const gl = begun();
  gl.clearColor(1, 0, 0.5, 1);
  gl.enable(gl.BLEND);
  gl.clear(gl.COLOR_BUFFER_BIT);
  expect(told).toEqual([]);
  flushPage();
  expect(told).toEqual([{ ask: '', isFrame: true, texts: [], commands: [['clearColor', 1, 0, 0.5, 1], ['enable', gl.BLEND], ['clear', gl.COLOR_BUFFER_BIT]] }]);
  // Nothing new is nothing to tell, and a state alone is no frame.
  flushPage();
  expect(told).toHaveLength(1);
  gl.disable(gl.BLEND);
  flushPage();
  expect(told[1]).toMatchObject({ isFrame: false, commands: [['disable', gl.BLEND]] });
});

it('asks the phone only after it has told it everything until then', () => {
  const gl = begun();
  answers = { error: json(gl.INVALID_ENUM) };
  gl.cullFace(1);
  expect(gl.getError()).toBe(gl.INVALID_ENUM);
  expect(told).toMatchObject([{ ask: 'error', isFrame: false, commands: [['cullFace', 1]] }]);
});

it('reads pixels back, which come as whole numbers in a text', () => {
  const gl = begun();
  // Six bytes are two words, of which the second has two bytes that nobody asked for.
  answers = { pixels: { words: `[${new Int32Array(Uint8Array.from([255, 0, 128, 255, 7, 8, 0, 0]).buffer).join()}]`, size: 6 } };
  const read = new Uint8Array(8).fill(9);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, read);
  expect([...read]).toEqual([255, 0, 128, 255, 7, 8, 9, 9]);
});

it('knows a program after one question, however much is asked of it', () => {
  const gl = begun();
  const program = gl.createProgram()!;
  for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, `source ${type}`);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  answers = { program: json({
    linked: true, log: '', blocks: [], varyings: [], attributes: [['place', gl.FLOAT_VEC2, 1, 3]],
    uniforms: [['color', gl.FLOAT_VEC4, 1, [5], -1, -1, -1, -1, 0], ['parts[0]', gl.FLOAT, 2, [7, 8], -1, -1, -1, -1, 0]],
  }) };
  expect(gl.getProgramParameter(program, gl.LINK_STATUS)).toBe(true);
  expect(gl.getAttribLocation(program, 'place')).toBe(3);
  expect(gl.getUniformLocation(program, 'nothing')).toBeNull();
  const [color, second] = [gl.getUniformLocation(program, 'color'), gl.getUniformLocation(program, 'parts[1]')];
  expect(gl.getActiveUniform(program, 1)).toMatchObject({ name: 'parts[0]', size: 2, type: gl.FLOAT });
  expect(told.map(({ ask }) => ask)).toEqual(['program']);
  expect(told[0]!.texts).toEqual([`source ${gl.VERTEX_SHADER}`, `source ${gl.FRAGMENT_SHADER}`]);

  told = [];
  gl.useProgram(program);
  gl.uniform4f(color, 1, 0.5, 0.25, 0);
  gl.uniform1f(second, 2);
  flushPage();
  const [, colored, one] = commands();
  // The place, how many numbers each has, how many there are, and then their bits.
  expect(colored!.slice(0, 4)).toEqual(['uniformFloats', 5, 4, 1]);
  expect([...new Float32Array(Int32Array.from(colored!.slice(4) as number[]).buffer)]).toEqual([1, 0.5, 0.25, 0]);
  expect(one!.slice(0, 4)).toEqual(['uniformFloats', 8, 1, 1]);
});

it('writes what a scene calls for each of its shapes as anything else', () => {
  const gl = begun();
  const [program, texture, buffer, array, framebuffer] = [gl.createProgram(), gl.createTexture(), gl.createBuffer(), gl.createVertexArray(), gl.createFramebuffer()];
  flushPage();
  told = [];
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.depthMask(false);
  gl.depthMask(true);
  gl.drawArrays(gl.TRIANGLES, 3, 6);
  gl.useProgram(null);
  gl.bindVertexArray(null);
  flushPage();
  const id = (object: unknown) => (object as { readonly id: number }).id;
  expect(commands()).toEqual([
    ['useProgram', id(program)], ['activeTexture', gl.TEXTURE3], ['bindTexture', gl.TEXTURE_2D, id(texture)], ['bindFramebuffer', gl.FRAMEBUFFER, id(framebuffer)],
    ['bindVertexArray', id(array)], ['bindBuffer', gl.ARRAY_BUFFER, id(buffer)], ['depthMask', 0], ['depthMask', 1], ['drawArrays', gl.TRIANGLES, 3, 6],
    ['useProgram', 0], ['bindVertexArray', expect.any(Number)],
  ]);
  // What was drawn on something else than the canvas is no frame.
  expect(told[0]!.isFrame).toBe(false);
});

it('shows each frame again, though it noted the one before only once', () => {
  const gl = begun();
  gl.useProgram(gl.createProgram());
  for (let frame = 0; frame < 2; frame++) {
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.drawArrays(gl.TRIANGLES, 3, 3);
    flushPage();
  }
  expect(told.map(({ isFrame }) => isFrame)).toEqual([true, true]);
});

it("names the canvas's own parts as a framebuffer has them, and those of a framebuffer as the app does", () => {
  const gl = begun();
  answers = { attachment: json(24) };
  gl.drawBuffers([gl.BACK]);
  gl.readBuffer(gl.BACK);
  gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR, gl.DEPTH, gl.STENCIL]);
  expect(gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH, gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE)).toBe(24);
  expect(commands()).toEqual([
    ['drawBuffers', 1, gl.COLOR_ATTACHMENT0], ['readBuffer', gl.COLOR_ATTACHMENT0],
    ['invalidateFramebuffer', gl.FRAMEBUFFER, 3, gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT, gl.STENCIL_ATTACHMENT],
  ]);
  told = [];
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
  gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  flushPage();
  expect(commands().slice(2)).toEqual([['drawBuffers', 2, gl.NONE, gl.COLOR_ATTACHMENT1], ['invalidateFramebuffer', gl.FRAMEBUFFER, 1, gl.DEPTH_ATTACHMENT]]);
});

it('has no bits for the stencil that a canvas did not ask for, whatever the phone draws it with', () => {
  const gl = begun();
  answers = { ints: json([8]) };
  expect([gl.getParameter(gl.DEPTH_BITS), gl.getParameter(gl.STENCIL_BITS)]).toEqual([8, 0]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  expect(gl.getParameter(gl.STENCIL_BITS)).toBe(8);
});

it('refuses what OpenGL ES would crash by, or read past the end for', () => {
  const gl = begun();
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  expect(gl.getError()).toBe(gl.INVALID_OPERATION);
  gl.useProgram(gl.createProgram());
  gl.enableVertexAttribArray(0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  expect(gl.getError()).toBe(gl.INVALID_OPERATION);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(6), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(3), gl.STATIC_DRAW);
  gl.drawElements(gl.TRIANGLES, 4, gl.UNSIGNED_SHORT, 0);
  expect(gl.getError()).toBe(gl.INVALID_OPERATION);
  expect(warned.join('\n')).toMatch(/without a program[^]*has no buffer[^]*past the end of the buffer/);

  gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0);
  flushPage();
  // None of those that were refused went to the phone.
  expect(commands().filter(([name]) => name.startsWith('draw'))).toEqual([['drawElements', gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0]]);
});

it('gives the first version what it names by extensions, in the formats that OpenGL ES 3 has them by', () => {
  const gl = begun('webgl');
  expect(gl).toBeInstanceOf(WebGLRenderingContext);
  expect('createVertexArray' in gl).toBe(false);
  expect(gl.getSupportedExtensions()).toContain('OES_vertex_array_object');
  expect(gl.getExtension('EXT_texture_filter_anisotropic')).toBeNull();
  const arrays = gl.getExtension('OES_vertex_array_object')!;
  arrays.bindVertexArrayOES(arrays.createVertexArrayOES());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([1, 0, 0, 1]));
  flushPage();
  const [, , upload] = commands();
  // `RGBA` with numbers that have a fraction is `RGBA32F` (0x8814), and the pixels are the last 16 bytes.
  expect(upload!.slice(0, 5)).toEqual(['upload', 0, gl.TEXTURE_2D, 0, 0x8814]);
  expect(upload!.slice(-5)).toEqual([16, 0x3f800000, 0, 0, 0x3f800000]);
});

it('gives a canvas one kind of context for good, and none where there is no way to the graphics chip', () => {
  const canvas = canvasOf();
  const gl = canvas.getContext('webgl2');
  expect(canvas.getContext('webgl2')).toBe(gl);
  expect(canvas.getContext('2d')).toBeNull();
  expect(canvas.getContext('webgl')).toBeNull();
});

/** Have each look for contexts wait until `look` is called. */
function stubLooks() {
  let waiting: { call: () => void; time: number } | undefined;
  stubGlobal('setTimeout', (call: () => void, time: number) => { waiting = { call, time }; return 1; });
  stubGlobal('clearTimeout', () => { waiting = undefined; });
  return {
    time: () => waiting?.time,
    look() {
      const { call } = waiting!;
      waiting = undefined;
      call();
    },
  };
}

it('rests while its canvas is off the page, once the phone knows what a closed view gave back', () => {
  const looks = stubLooks();
  const gl = begun();
  const buffer = gl.createBuffer();
  gl.clear(gl.COLOR_BUFFER_BIT);
  flushPage();
  told = [];
  // As a renderer that is closed does, with nothing drawn after it.
  gl.deleteBuffer(buffer);
  looks.look();
  expect(told.map(({ ask, commands: given }) => [ask, given.map(([name]) => name)])).toEqual([['rest', ['drop']]]);
  expect(looks.time()).toBe(1000);

  // What was drawn is still to be shown.
  told = [];
  gl.clear(gl.COLOR_BUFFER_BIT);
  looks.look();
  expect(told).toEqual([]);
});

it('keeps what an app asked to have kept, and leaves a canvas on the page alone', () => {
  const looks = stubLooks();
  canvasOf().getContext('webgl2', { preserveDrawingBuffer: true });
  const shown = canvasOf();
  Object.defineProperty(shown, 'isConnected', { value: true });
  shown.getContext('webgl2');
  flushPage();
  told = [];
  looks.look();
  expect(told).toEqual([]);
});

it('gives a context back that nobody has any more, though no other is asked for', () => {
  const looks = stubLooks();
  let isGone = false;
  stubGlobal('WeakRef', class {
    constructor(readonly held: object) {}
    deref() { return isGone ? undefined : this.held; }
  });
  begun();
  isGone = true;
  looks.look();
  expect(told.map(({ ask }) => ask)).toEqual(['lose']);
  expect(looks.time()).toBeUndefined();
});

it('is resized with its canvas, by the number of its pixels', () => {
  const canvas = canvasOf();
  const gl = canvas.getContext('webgl2')!;
  flushPage();
  told = [];
  canvas.width = 80;
  flushPage();
  expect(commands()).toEqual([['resize', 80, 30]]);
  expect([gl.drawingBufferWidth, gl.drawingBufferHeight]).toEqual([80, 30]);
});

/**
 * WebGL's extensions: `gl.getExtension('EXT_texture_filter_anisotropic')`.
 *
 * Each stands on something that OpenGL ES 3 has, or on an extension that the device's own OpenGL names. An app is told of
 * those only.
 *
 * https://registry.khronos.org/webgl/extensions/
 */
import { bindVertexArray, createVertexArray, deleteVertexArray, drawArraysInstanced, drawBuffers, drawElementsInstanced, vertexAttribDivisor, type WebGLContext } from './context';
import { WebGLVertexArrayObject } from './objects';

interface Extension {
  /** The versions of WebGL that have it. The second has much of the first's extensions in itself. */
  readonly versions: readonly (1 | 2)[];
  /** One of these is what the device must have. None for what OpenGL ES 3 has itself. */
  readonly needs?: readonly string[];
  readonly make?: (gl: WebGLContext) => Readonly<Record<string, unknown>>;
}

/** The formats of an extension for textures that are packed, which `COMPRESSED_TEXTURE_FORMATS` lists once it is asked for. */
function packed(formats: Readonly<Record<string, number>>) {
  return (gl: WebGLContext) => {
    Object.values(formats).forEach((format) => gl.compressedFormats.add(format));
    return formats;
  };
}

/** ASTC's: a size of block, with its number, and the same for colours in sRGB. */
const ASTC = Object.fromEntries(['4x4', '5x4', '5x5', '6x5', '6x6', '8x5', '8x6', '8x8', '10x5', '10x6', '10x8', '10x10', '12x10', '12x12'].flatMap((size, index) => [
  [`COMPRESSED_RGBA_ASTC_${size}_KHR`, 0x93b0 + index],
  [`COMPRESSED_SRGB8_ALPHA8_ASTC_${size}_KHR`, 0x93d0 + index],
]));

const S3TC = ['GL_EXT_texture_compression_s3tc'];

const EXTENSIONS: Readonly<Record<string, Extension>> = {
  ANGLE_instanced_arrays: {
    versions: [1],
    make: (gl) => ({
      VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE: 0x88fe,
      drawArraysInstancedANGLE: (mode: number, first: number, count: number, instances: number) => drawArraysInstanced(gl, mode, first, count, instances),
      drawElementsInstancedANGLE: (mode: number, count: number, type: number, offset: number, instances: number) => drawElementsInstanced(gl, mode, count, type, offset, instances),
      vertexAttribDivisorANGLE: (index: number, divisor: number) => vertexAttribDivisor(gl, index, divisor),
    }),
  },
  EXT_blend_minmax: { versions: [1], make: () => ({ MIN_EXT: 0x8007, MAX_EXT: 0x8008 }) },
  EXT_color_buffer_float: { versions: [2], needs: ['GL_EXT_color_buffer_float'] },
  EXT_color_buffer_half_float: {
    versions: [1, 2],
    needs: ['GL_EXT_color_buffer_half_float', 'GL_EXT_color_buffer_float'],
    make: () => ({ RGBA16F_EXT: 0x881a, RGB16F_EXT: 0x881b, FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE_EXT: 0x8211, UNSIGNED_NORMALIZED_EXT: 0x8c17 }),
  },
  EXT_float_blend: { versions: [1, 2], needs: ['GL_EXT_float_blend'] },
  EXT_frag_depth: { versions: [1], needs: ['GL_EXT_frag_depth'] },
  EXT_sRGB: { versions: [1], make: () => ({ SRGB_EXT: 0x8c40, SRGB_ALPHA_EXT: 0x8c42, SRGB8_ALPHA8_EXT: 0x8c43, FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING_EXT: 0x8210 }) },
  EXT_shader_texture_lod: { versions: [1], needs: ['GL_EXT_shader_texture_lod'] },
  EXT_texture_filter_anisotropic: {
    versions: [1, 2],
    needs: ['GL_EXT_texture_filter_anisotropic'],
    make: () => ({ TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff }),
  },
  OES_element_index_uint: { versions: [1] },
  OES_standard_derivatives: { versions: [1], needs: ['GL_OES_standard_derivatives'], make: () => ({ FRAGMENT_SHADER_DERIVATIVE_HINT_OES: 0x8b8b }) },
  OES_texture_float: { versions: [1] },
  OES_texture_float_linear: { versions: [1, 2], needs: ['GL_OES_texture_float_linear'] },
  OES_texture_half_float: { versions: [1], make: () => ({ HALF_FLOAT_OES: 0x8d61 }) },
  OES_texture_half_float_linear: { versions: [1] },
  OES_vertex_array_object: {
    versions: [1],
    make: (gl) => ({
      VERTEX_ARRAY_BINDING_OES: 0x85b5,
      createVertexArrayOES: () => createVertexArray(gl),
      deleteVertexArrayOES: (array: WebGLVertexArrayObject | null) => deleteVertexArray(gl, array),
      isVertexArrayOES: (array: unknown) => gl.is(array, WebGLVertexArrayObject),
      bindVertexArrayOES: (array: WebGLVertexArrayObject | null) => bindVertexArray(gl, array),
    }),
  },
  WEBGL_color_buffer_float: { versions: [1], needs: ['GL_EXT_color_buffer_float'], make: () => ({ RGBA32F_EXT: 0x8814, FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE_EXT: 0x8211, UNSIGNED_NORMALIZED_EXT: 0x8c17 }) },
  WEBGL_compressed_texture_astc: {
    versions: [1, 2],
    needs: ['GL_KHR_texture_compression_astc_ldr'],
    make: (gl) => ({ ...packed(ASTC)(gl), getSupportedProfiles: () => ['ldr'] }),
  },
  WEBGL_compressed_texture_etc: {
    versions: [1, 2],
    make: packed({
      COMPRESSED_R11_EAC: 0x9270, COMPRESSED_SIGNED_R11_EAC: 0x9271, COMPRESSED_RG11_EAC: 0x9272, COMPRESSED_SIGNED_RG11_EAC: 0x9273,
      COMPRESSED_RGB8_ETC2: 0x9274, COMPRESSED_SRGB8_ETC2: 0x9275, COMPRESSED_RGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9276,
      COMPRESSED_SRGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9277, COMPRESSED_RGBA8_ETC2_EAC: 0x9278, COMPRESSED_SRGB8_ALPHA8_ETC2_EAC: 0x9279,
    }),
  },
  WEBGL_compressed_texture_s3tc: {
    versions: [1, 2],
    needs: S3TC,
    make: packed({ COMPRESSED_RGB_S3TC_DXT1_EXT: 0x83f0, COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1, COMPRESSED_RGBA_S3TC_DXT3_EXT: 0x83f2, COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3 }),
  },
  WEBGL_debug_renderer_info: { versions: [1, 2], make: () => ({ UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 }) },
  WEBGL_depth_texture: { versions: [1], make: () => ({ UNSIGNED_INT_24_8_WEBGL: 0x84fa }) },
  WEBGL_draw_buffers: {
    versions: [1],
    needs: ['GL_EXT_draw_buffers'],
    make: (gl) => ({
      ...Object.fromEntries(Array.from({ length: 16 }, (_, index) => [[`COLOR_ATTACHMENT${index}_WEBGL`, 0x8ce0 + index], [`DRAW_BUFFER${index}_WEBGL`, 0x8825 + index]]).flat()),
      MAX_COLOR_ATTACHMENTS_WEBGL: 0x8cdf,
      MAX_DRAW_BUFFERS_WEBGL: 0x8824,
      drawBuffersWEBGL: (places: readonly number[]) => drawBuffers(gl, places),
    }),
  },
  WEBGL_lose_context: { versions: [1, 2], make: (gl) => ({ loseContext: () => gl.lose(), restoreContext() {} }) },
};

const names = new WeakMap<object, string[]>();

/** The extensions that an app can have of this context. */
export function extensionNames(gl: WebGLContext): string[] {
  let found = names.get(gl);
  if (found === undefined) {
    const has = new Set(gl.beginning.extensions);
    const version = gl.isWebGL2 ? 2 : 1;
    found = Object.entries(EXTENSIONS)
      .filter(([, { versions, needs }]) => versions.includes(version) && (needs === undefined || needs.some((name) => has.has(name))))
      .map(([name]) => name);
    names.set(gl, found);
  }
  return [...found];
}

export function makeExtension(gl: WebGLContext, name: string): object {
  return { ...EXTENSIONS[name]?.make?.(gl) };
}

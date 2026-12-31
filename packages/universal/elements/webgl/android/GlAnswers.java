package dev.auwla.host;

import static android.opengl.GLES30.*;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * What a page asks about its WebGL context, once all it wrote down before that is done. The answers are JSON, in the forms
 * that `elements/webgl/objects.ts` and `context.ts` name, or bytes.
 */
final class GlAnswers {

    private static final int MOST_ANISOTROPY = 0x84FF;

    /** The limits that a page may ask for. It gets them all at once, as they stay the same. */
    private static final int[] LIMITS = {
        GL_MAX_TEXTURE_SIZE, GL_MAX_VIEWPORT_DIMS, GL_SUBPIXEL_BITS, GL_MAX_RENDERBUFFER_SIZE, GL_MAX_CUBE_MAP_TEXTURE_SIZE,
        GL_MAX_VERTEX_ATTRIBS, GL_MAX_TEXTURE_IMAGE_UNITS, GL_MAX_VERTEX_TEXTURE_IMAGE_UNITS, GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS,
        GL_MAX_VERTEX_UNIFORM_VECTORS, GL_MAX_VARYING_VECTORS, GL_MAX_FRAGMENT_UNIFORM_VECTORS, GL_MAX_3D_TEXTURE_SIZE,
        GL_MAX_ELEMENTS_VERTICES, GL_MAX_ELEMENTS_INDICES, GL_MAX_DRAW_BUFFERS, GL_MAX_ARRAY_TEXTURE_LAYERS, GL_MIN_PROGRAM_TEXEL_OFFSET,
        GL_MAX_PROGRAM_TEXEL_OFFSET, GL_MAX_VERTEX_UNIFORM_BLOCKS, GL_MAX_FRAGMENT_UNIFORM_BLOCKS, GL_MAX_COMBINED_UNIFORM_BLOCKS,
        GL_MAX_UNIFORM_BUFFER_BINDINGS, GL_MAX_UNIFORM_BLOCK_SIZE, GL_MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS,
        GL_MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS, GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT, GL_MAX_FRAGMENT_UNIFORM_COMPONENTS,
        GL_MAX_VERTEX_UNIFORM_COMPONENTS, GL_MAX_VARYING_COMPONENTS, GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS,
        GL_MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS, GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS, GL_MAX_COLOR_ATTACHMENTS,
        GL_MAX_SAMPLES, GL_MAX_ELEMENT_INDEX, GL_MAX_SERVER_WAIT_TIMEOUT, GL_MAX_VERTEX_OUTPUT_COMPONENTS, GL_MAX_FRAGMENT_INPUT_COMPONENTS,
    };

    private GlAnswers() {}

    static String problem(String why) {
        try {
            return new JSONObject().put("problem", why).toString();
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    static String beginning() {
        try {
            JSONObject limits = new JSONObject();
            // Room for two, as one of them is a width and a height.
            long[] value = new long[2];
            for (int limit : LIMITS) {
                glGetInteger64v(limit, value, 0);
                limits.put(String.valueOf(limit), value[0]);
            }
            float[] fraction = new float[2];
            for (int range : new int[] {GL_ALIASED_POINT_SIZE_RANGE, GL_ALIASED_LINE_WIDTH_RANGE}) {
                glGetFloatv(range, fraction, 0);
                limits.put(String.valueOf(range), fraction[1]);
            }
            glGetFloatv(GL_MAX_TEXTURE_LOD_BIAS, fraction, 0);
            limits.put(String.valueOf(GL_MAX_TEXTURE_LOD_BIAS), fraction[0]);
            // A page may wait no time at all.
            limits.put(String.valueOf(0x9247), 0);

            String extensions = String.valueOf(glGetString(GL_EXTENSIONS));
            if (extensions.contains("GL_EXT_texture_filter_anisotropic")) {
                glGetFloatv(MOST_ANISOTROPY, fraction, 0);
                limits.put(String.valueOf(MOST_ANISOTROPY), fraction[0]);
            }

            JSONObject precisions = new JSONObject();
            for (int stage : new int[] {GL_VERTEX_SHADER, GL_FRAGMENT_SHADER}) {
                JSONArray all = new JSONArray();
                for (int precision = GL_LOW_FLOAT; precision <= GL_HIGH_INT; precision++) {
                    int[] range = new int[2];
                    int[] bits = new int[1];
                    glGetShaderPrecisionFormat(stage, precision, range, 0, bits, 0);
                    all.put(new JSONArray().put(range[0]).put(range[1]).put(bits[0]));
                }
                precisions.put(String.valueOf(stage), all);
            }
            JSONArray names = new JSONArray();
            for (String name : extensions.trim().split("\\s+")) {
                names.put(name);
            }
            // Nothing of what was asked here is an error of the page's.
            whileThereAreErrors();
            return new JSONObject().put("limits", limits).put("precisions", precisions).put("extensions", names)
                .put("vendor", glGetString(GL_VENDOR)).put("renderer", glGetString(GL_RENDERER)).toString();
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    private static void whileThereAreErrors() {
        for (int count = 0; count < 16 && glGetError() != GL_NO_ERROR; count++) {
            // The next one.
        }
    }

    /** A `String` with JSON, a `byte[]`, or null. */
    static Object answer(GlContext context, GlWork work) {
        double[] numbers = work.numbers;
        int[] one = new int[1];
        try {
            switch (work.ask) {
                case "error": {
                    int error = context.error;
                    context.error = 0;
                    return String.valueOf(error != 0 ? error : glGetError());
                }
                case "floats": {
                    float[] values = new float[16];
                    glGetFloatv((int) numbers[0], values, 0);
                    JSONArray said = new JSONArray();
                    for (int index = 0; index < numbers[1]; index++) {
                        said.put(values[index]);
                    }
                    return said.toString();
                }
                case "ints": {
                    int[] values = new int[16];
                    glGetIntegerv((int) numbers[0], values, 0);
                    return list(values, (int) numbers[1]);
                }
                case "booleans": {
                    boolean[] values = new boolean[16];
                    glGetBooleanv((int) numbers[0], values, 0);
                    values[0] = context.isEnabled((int) numbers[0], values[0]);
                    JSONArray said = new JSONArray();
                    for (int index = 0; index < numbers[1]; index++) {
                        said.put(values[index]);
                    }
                    return said.toString();
                }
                case "shader": {
                    int shader = context.name((int) numbers[0]);
                    glGetShaderiv(shader, GL_COMPILE_STATUS, one, 0);
                    return new JSONObject().put("compiled", one[0] != 0).put("log", glGetShaderInfoLog(shader)).toString();
                }
                case "program":
                    return program(context.name((int) numbers[0]));
                case "validated":
                    glGetProgramiv(context.name((int) numbers[0]), GL_VALIDATE_STATUS, one, 0);
                    return String.valueOf(one[0] != 0);
                case "fragment":
                    return String.valueOf(glGetFragDataLocation(context.name((int) numbers[0]), work.words[0]));
                case "uniform":
                    return uniform(context.name((int) numbers[0]), (int) numbers[1], (int) numbers[2], (int) numbers[3]);
                case "framebufferStatus":
                    return String.valueOf(glCheckFramebufferStatus((int) numbers[0]));
                case "attachment":
                    glGetFramebufferAttachmentParameteriv((int) numbers[0], context.part((int) numbers[0], (int) numbers[1], GL_BACK), (int) numbers[2], one, 0);
                    return String.valueOf(one[0]);
                case "renderbuffer":
                    glGetRenderbufferParameteriv((int) numbers[0], (int) numbers[1], one, 0);
                    return String.valueOf(one[0]);
                case "texture": {
                    float[] value = new float[1];
                    glGetTexParameterfv((int) numbers[0], (int) numbers[1], value, 0);
                    return String.valueOf(value[0]);
                }
                case "sampler": {
                    float[] value = new float[1];
                    glGetSamplerParameterfv(context.name((int) numbers[0]), (int) numbers[1], value, 0);
                    return String.valueOf(value[0]);
                }
                case "samples": {
                    glGetInternalformativ((int) numbers[0], (int) numbers[1], GL_NUM_SAMPLE_COUNTS, 1, one, 0);
                    int[] counts = new int[Math.max(1, one[0])];
                    glGetInternalformativ((int) numbers[0], (int) numbers[1], GL_SAMPLES, counts.length, counts, 0);
                    return list(counts, one[0]);
                }
                case "query":
                    glGetQueryObjectuiv(context.name((int) numbers[0]), (int) numbers[1], one, 0);
                    return String.valueOf(Integer.toUnsignedLong(one[0]));
                case "wait":
                    return String.valueOf(context.waitFor((int) numbers[0], (long) Math.max(0, numbers[1])));
                case "pixels":
                    return pixels(context, numbers);
                case "buffer":
                    return buffer((int) numbers[0], (int) numbers[1], (int) numbers[2]);
                case "picture":
                    PictureStore.ALL.keep(work.words[0], context.pixels());
                    return null;
                case "address":
                    return JSONObject.quote(CanvasPicture.address(context.pixels(), work.words[0], numbers[0]));
                default:
                    Log.e("Auwla", "WebGL was asked something unknown: " + work.ask);
                    return null;
            }
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String list(int[] values, int count) {
        JSONArray said = new JSONArray();
        for (int index = 0; index < count; index++) {
            said.put(values[index]);
        }
        return said.toString();
    }

    private static int of(int program, int name) {
        int[] one = new int[1];
        glGetProgramiv(program, name, one, 0);
        return one[0];
    }

    /** All that a page may ask of a program, for it asks for most of it (`Linked` in `objects.ts`). */
    private static String program(int program) throws JSONException {
        JSONObject said = new JSONObject();
        boolean isLinked = of(program, GL_LINK_STATUS) != 0;
        JSONArray uniforms = new JSONArray();
        JSONArray attributes = new JSONArray();
        JSONArray blocks = new JSONArray();
        JSONArray varyings = new JSONArray();
        if (isLinked) {
            uniforms(program, uniforms);
            int[] size = new int[1];
            int[] type = new int[1];
            for (int index = 0; index < of(program, GL_ACTIVE_ATTRIBUTES); index++) {
                String name = glGetActiveAttrib(program, index, size, 0, type, 0);
                attributes.put(new JSONArray().put(name).put(type[0]).put(size[0]).put(glGetAttribLocation(program, name)));
            }
            for (int index = 0; index < of(program, GL_ACTIVE_UNIFORM_BLOCKS); index++) {
                blocks.put(block(program, index));
            }
            for (int index = 0; index < of(program, GL_TRANSFORM_FEEDBACK_VARYINGS); index++) {
                String name = glGetTransformFeedbackVarying(program, index, size, 0, type, 0);
                varyings.put(new JSONArray().put(name).put(type[0]).put(size[0]));
            }
        }
        return said.put("linked", isLinked).put("log", String.valueOf(glGetProgramInfoLog(program))).put("uniforms", uniforms)
            .put("attributes", attributes).put("blocks", blocks).put("varyings", varyings).toString();
    }

    private static void uniforms(int program, JSONArray into) {
        int count = of(program, GL_ACTIVE_UNIFORMS);
        if (count == 0) {
            return;
        }
        int[] all = new int[count];
        for (int index = 0; index < count; index++) {
            all[index] = index;
        }
        int[] asked = {GL_UNIFORM_BLOCK_INDEX, GL_UNIFORM_OFFSET, GL_UNIFORM_ARRAY_STRIDE, GL_UNIFORM_MATRIX_STRIDE, GL_UNIFORM_IS_ROW_MAJOR};
        int[][] found = new int[asked.length][count];
        for (int each = 0; each < asked.length; each++) {
            glGetActiveUniformsiv(program, count, all, 0, asked[each], found[each], 0);
        }

        int[] size = new int[1];
        int[] type = new int[1];
        for (int index = 0; index < count; index++) {
            String name = glGetActiveUniform(program, index, size, 0, type, 0);
            JSONArray places = new JSONArray();
            if (found[0][index] == -1) {
                boolean isList = name.endsWith("[0]");
                String base = isList ? name.substring(0, name.length() - 3) : name;
                for (int each = 0; each < size[0]; each++) {
                    places.put(glGetUniformLocation(program, isList ? base + "[" + each + "]" : name));
                }
            }
            JSONArray uniform = new JSONArray().put(name).put(type[0]).put(size[0]).put(places);
            for (int each = 0; each < asked.length; each++) {
                if (asked[each] == GL_UNIFORM_IS_ROW_MAJOR) {
                    uniform.put(found[each][index] != 0);
                } else {
                    uniform.put(found[each][index]);
                }
            }
            into.put(uniform);
        }
    }

    private static JSONArray block(int program, int index) {
        int[] one = new int[1];
        JSONArray block = new JSONArray().put(glGetActiveUniformBlockName(program, index));
        for (int name : new int[] {GL_UNIFORM_BLOCK_DATA_SIZE, GL_UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER, GL_UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER, GL_UNIFORM_BLOCK_ACTIVE_UNIFORMS}) {
            glGetActiveUniformBlockiv(program, index, name, one, 0);
            if (name != GL_UNIFORM_BLOCK_ACTIVE_UNIFORMS) {
                block.put(one[0]);
            }
        }
        int[] uniforms = new int[Math.max(1, one[0])];
        glGetActiveUniformBlockiv(program, index, GL_UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES, uniforms, 0);
        JSONArray indices = new JSONArray();
        for (int each = 0; each < one[0]; each++) {
            indices.put(uniforms[each]);
        }
        return block.put(indices);
    }

    /** `kind` is 0 for numbers with a fraction, 1 for whole ones and 2 for whole ones that are never below zero. */
    private static String uniform(int program, int place, int count, int kind) throws JSONException {
        JSONArray said = new JSONArray();
        if (kind == 0) {
            float[] values = new float[16];
            glGetUniformfv(program, place, values, 0);
            for (int index = 0; index < count; index++) {
                said.put(values[index]);
            }
            return said.toString();
        }
        int[] values = new int[16];
        if (kind == 1) {
            glGetUniformiv(program, place, values, 0);
            return list(values, count);
        }
        glGetUniformuiv(program, place, values, 0);
        for (int index = 0; index < count; index++) {
            said.put(Integer.toUnsignedLong(values[index]));
        }
        return said.toString();
    }

    /** `readPixels`, in the layout that `pixelStorei` asks for. */
    private static byte[] pixels(GlContext context, double[] numbers) {
        int width = (int) numbers[2];
        int height = (int) numbers[3];
        int format = (int) numbers[4];
        int type = (int) numbers[5];
        int each = GlPixels.bytesFor(format, type);
        int[] layout = new int[4];
        glGetIntegerv(GL_PACK_ALIGNMENT, layout, 0);
        glGetIntegerv(GL_PACK_ROW_LENGTH, layout, 1);
        glGetIntegerv(GL_PACK_SKIP_ROWS, layout, 2);
        glGetIntegerv(GL_PACK_SKIP_PIXELS, layout, 3);
        int row = ((layout[1] > 0 ? layout[1] : width) * each + layout[0] - 1) / layout[0] * layout[0];
        int size = width <= 0 || height <= 0 ? 0 : layout[2] * row + layout[3] * each + (height - 1) * row + width * each;
        ByteBuffer read = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder());
        context.reading(() -> glReadPixels((int) numbers[0], (int) numbers[1], width, height, format, type, read));
        byte[] bytes = new byte[size];
        read.rewind();
        read.get(bytes);
        return bytes;
    }

    private static byte[] buffer(int target, int offset, int length) {
        byte[] bytes = new byte[length];
        if (length > 0) {
            ByteBuffer mapped = (ByteBuffer) glMapBufferRange(target, offset, length, GL_MAP_READ_BIT);
            if (mapped != null) {
                mapped.get(bytes);
                glUnmapBuffer(target);
            }
        }
        return bytes;
    }
}

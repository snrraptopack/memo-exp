package dev.auwla.host;

import static android.opengl.GLES30.*;

import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;

/**
 * Android's player of what a page draws with WebGL: it reads the commands that `elements/webgl/commands.ts` writes, and
 * calls OpenGL ES with them.
 *
 * The numbers are the places in the list there, and a test compares the two (`tests/webgl-players.test.ts`).
 */
final class GlCommands {

    private static final int RESIZE = 0;
    private static final int CREATE = 1;
    private static final int DROP = 2;
    private static final int ACTIVE_TEXTURE = 3;
    private static final int BLEND_COLOR = 4;
    private static final int BLEND_EQUATION = 5;
    private static final int BLEND_EQUATION_SEPARATE = 6;
    private static final int BLEND_FUNC = 7;
    private static final int BLEND_FUNC_SEPARATE = 8;
    private static final int CLEAR = 9;
    private static final int CLEAR_COLOR = 10;
    private static final int CLEAR_DEPTH = 11;
    private static final int CLEAR_STENCIL = 12;
    private static final int COLOR_MASK = 13;
    private static final int CULL_FACE = 14;
    private static final int DEPTH_FUNC = 15;
    private static final int DEPTH_MASK = 16;
    private static final int DEPTH_RANGE = 17;
    private static final int DISABLE = 18;
    private static final int ENABLE = 19;
    private static final int FINISH = 20;
    private static final int FLUSH = 21;
    private static final int FRONT_FACE = 22;
    private static final int GENERATE_MIPMAP = 23;
    private static final int HINT = 24;
    private static final int LINE_WIDTH = 25;
    private static final int POLYGON_OFFSET = 26;
    private static final int SAMPLE_COVERAGE = 27;
    private static final int SCISSOR = 28;
    private static final int STENCIL_FUNC = 29;
    private static final int STENCIL_FUNC_SEPARATE = 30;
    private static final int STENCIL_MASK = 31;
    private static final int STENCIL_MASK_SEPARATE = 32;
    private static final int STENCIL_OP = 33;
    private static final int STENCIL_OP_SEPARATE = 34;
    private static final int TEX_PARAMETERF = 35;
    private static final int TEX_PARAMETERI = 36;
    private static final int VIEWPORT = 37;
    private static final int COPY_TEX_IMAGE2_D = 38;
    private static final int COPY_TEX_SUB_IMAGE2_D = 39;
    private static final int RENDERBUFFER_STORAGE = 40;
    private static final int READ_BUFFER = 41;
    private static final int COPY_BUFFER_SUB_DATA = 42;
    private static final int BLIT_FRAMEBUFFER = 43;
    private static final int CLEAR_BUFFERFI = 44;
    private static final int BEGIN_TRANSFORM_FEEDBACK = 45;
    private static final int END_TRANSFORM_FEEDBACK = 46;
    private static final int PAUSE_TRANSFORM_FEEDBACK = 47;
    private static final int RESUME_TRANSFORM_FEEDBACK = 48;
    private static final int TEX_STORAGE2_D = 49;
    private static final int TEX_STORAGE3_D = 50;
    private static final int COPY_TEX_SUB_IMAGE3_D = 51;
    private static final int RENDERBUFFER_STORAGE_MULTISAMPLE = 52;
    private static final int PIXEL_STOREI = 53;
    private static final int DRAW_ARRAYS = 54;
    private static final int DRAW_ARRAYS_INSTANCED = 55;
    private static final int DRAW_ELEMENTS = 56;
    private static final int DRAW_ELEMENTS_INSTANCED = 57;
    private static final int DRAW_RANGE_ELEMENTS = 58;
    private static final int DISABLE_VERTEX_ATTRIB_ARRAY = 59;
    private static final int ENABLE_VERTEX_ATTRIB_ARRAY = 60;
    private static final int VERTEX_ATTRIB_DIVISOR = 61;
    private static final int VERTEX_ATTRIB4F = 62;
    private static final int VERTEX_ATTRIB_I4I = 63;
    private static final int VERTEX_ATTRIB_I4UI = 64;
    private static final int VERTEX_ATTRIB_POINTER = 65;
    private static final int VERTEX_ATTRIB_I_POINTER = 66;
    private static final int UNIFORM_FLOATS = 67;
    private static final int UNIFORM_INTS = 68;
    private static final int UNIFORM_UINTS = 69;
    private static final int UNIFORM_MATRIX = 70;
    private static final int UNIFORM_BLOCK_BINDING = 71;
    private static final int BUFFER_SIZE = 72;
    private static final int BUFFER_DATA = 73;
    private static final int BUFFER_SUB_DATA = 74;
    private static final int CLEAR_BUFFERFV = 75;
    private static final int CLEAR_BUFFERIV = 76;
    private static final int CLEAR_BUFFERUIV = 77;
    private static final int ATTACH_SHADER = 78;
    private static final int DETACH_SHADER = 79;
    private static final int BIND_ATTRIB_LOCATION = 80;
    private static final int BIND_BUFFER = 81;
    private static final int BIND_BUFFER_BASE = 82;
    private static final int BIND_BUFFER_RANGE = 83;
    private static final int BIND_FRAMEBUFFER = 84;
    private static final int BIND_RENDERBUFFER = 85;
    private static final int BIND_SAMPLER = 86;
    private static final int BIND_TEXTURE = 87;
    private static final int BIND_TRANSFORM_FEEDBACK = 88;
    private static final int BIND_VERTEX_ARRAY = 89;
    private static final int FRAMEBUFFER_RENDERBUFFER = 90;
    private static final int FRAMEBUFFER_TEXTURE2_D = 91;
    private static final int FRAMEBUFFER_TEXTURE_LAYER = 92;
    private static final int COMPILE_SHADER = 93;
    private static final int SHADER_SOURCE = 94;
    private static final int LINK_PROGRAM = 95;
    private static final int USE_PROGRAM = 96;
    private static final int VALIDATE_PROGRAM = 97;
    private static final int SAMPLER_PARAMETERF = 98;
    private static final int SAMPLER_PARAMETERI = 99;
    private static final int BEGIN_QUERY = 100;
    private static final int END_QUERY = 101;
    private static final int FENCE_SYNC = 102;
    private static final int TRANSFORM_FEEDBACK_VARYINGS = 103;
    private static final int DRAW_BUFFERS = 104;
    private static final int INVALIDATE_FRAMEBUFFER = 105;
    private static final int INVALIDATE_SUB_FRAMEBUFFER = 106;
    private static final int UPLOAD = 107;
    private static final int READ_PIXELS_TO_BUFFER = 108;

    /** Memory that OpenGL can read, used again for each frame. */
    private static final int MOST_KEPT = 4_000_000;
    private static ByteBuffer memory = make(65_536);

    private final GlContext context;
    private final GlWork work;
    private final ByteBuffer bytes;
    private final IntBuffer ints;
    private final FloatBuffer floats;
    /** Where the words of the command begin that is being done. */
    private int at;

    private GlCommands(GlContext context, GlWork work, ByteBuffer bytes) {
        this.context = context;
        this.work = work;
        this.bytes = bytes;
        this.ints = bytes.asIntBuffer();
        this.floats = bytes.asFloatBuffer();
    }

    private static ByteBuffer make(int size) {
        return ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder());
    }

    /** Do all the commands in `work`, in order. */
    static void run(GlContext context, GlWork work) {
        int size = work.commands.length;
        if (memory.capacity() < size) {
            memory = make(size);
        }
        memory.clear();
        memory.put(work.commands);
        memory.clear();
        new GlCommands(context, work, memory).runAll(size / 4);
        if (memory.capacity() > MOST_KEPT) {
            memory = make(65_536);
        }
    }

    private void runAll(int words) {
        int next = 0;
        while (next + 1 < words) {
            int command = ints.get(next);
            at = next + 2;
            next = at + ints.get(next + 1);
            try {
                run(command);
            } catch (RuntimeException error) {
                // Java's own checks of what OpenGL is given. The next command may still be done.
                context.error = GL_INVALID_OPERATION;
                Log.e("Auwla", "WebGL could not do the command " + command + ".", error);
            }
        }
    }

    private int i(int index) {
        return ints.get(at + index);
    }

    private float f(int index) {
        return floats.get(at + index);
    }

    private boolean is(int index) {
        return i(index) != 0;
    }

    /** What the page knows by the number that is there. */
    private int name(int index) {
        return context.name(i(index));
    }

    private String text(int index) {
        return work.texts[i(index)];
    }

    private FloatBuffer floats(int index) {
        floats.position(at + index);
        return floats;
    }

    private IntBuffer ints(int index) {
        ints.position(at + index);
        return ints;
    }

    private int[] list(int index, int count) {
        int[] list = new int[count];
        for (int each = 0; each < count; each++) {
            list[each] = i(index + each);
        }
        return list;
    }

    /** The bytes at the end of a command, behind the word with how many there are. */
    private ByteBuffer bytes(int index) {
        int from = (at + index + 1) * 4;
        ByteBuffer part = bytes.duplicate().order(ByteOrder.nativeOrder());
        part.limit(from + i(index)).position(from);
        return part;
    }

    private void run(int command) {
        switch (command) {
            case RESIZE: context.resize(i(0), i(1)); break;
            case CREATE: context.make(i(0), i(1), i(2)); break;
            case DROP: context.drop(i(0), i(1)); break;

            case ACTIVE_TEXTURE: glActiveTexture(i(0)); break;
            case BLEND_COLOR: glBlendColor(f(0), f(1), f(2), f(3)); break;
            case BLEND_EQUATION: glBlendEquation(i(0)); break;
            case BLEND_EQUATION_SEPARATE: glBlendEquationSeparate(i(0), i(1)); break;
            case BLEND_FUNC: glBlendFunc(i(0), i(1)); break;
            case BLEND_FUNC_SEPARATE: glBlendFuncSeparate(i(0), i(1), i(2), i(3)); break;
            case CLEAR: glClear(i(0)); break;
            case CLEAR_COLOR: glClearColor(f(0), f(1), f(2), f(3)); break;
            case CLEAR_DEPTH: glClearDepthf(f(0)); break;
            case CLEAR_STENCIL: glClearStencil(i(0)); break;
            case COLOR_MASK: glColorMask(is(0), is(1), is(2), is(3)); break;
            case CULL_FACE: glCullFace(i(0)); break;
            case DEPTH_FUNC: glDepthFunc(i(0)); break;
            case DEPTH_MASK: glDepthMask(is(0)); break;
            case DEPTH_RANGE: glDepthRangef(f(0), f(1)); break;
            case DISABLE: context.enable(i(0), false); break;
            case ENABLE: context.enable(i(0), true); break;
            case FINISH: glFinish(); break;
            case FLUSH: glFlush(); break;
            case FRONT_FACE: glFrontFace(i(0)); break;
            case GENERATE_MIPMAP: glGenerateMipmap(i(0)); break;
            case HINT: glHint(i(0), i(1)); break;
            case LINE_WIDTH: glLineWidth(f(0)); break;
            case POLYGON_OFFSET: glPolygonOffset(f(0), f(1)); break;
            case SAMPLE_COVERAGE: glSampleCoverage(f(0), is(1)); break;
            case SCISSOR: glScissor(i(0), i(1), i(2), i(3)); break;
            case STENCIL_FUNC: glStencilFunc(i(0), i(1), i(2)); break;
            case STENCIL_FUNC_SEPARATE: glStencilFuncSeparate(i(0), i(1), i(2), i(3)); break;
            case STENCIL_MASK: glStencilMask(i(0)); break;
            case STENCIL_MASK_SEPARATE: glStencilMaskSeparate(i(0), i(1)); break;
            case STENCIL_OP: glStencilOp(i(0), i(1), i(2)); break;
            case STENCIL_OP_SEPARATE: glStencilOpSeparate(i(0), i(1), i(2), i(3)); break;
            case TEX_PARAMETERF: glTexParameterf(i(0), i(1), f(2)); break;
            case TEX_PARAMETERI: glTexParameteri(i(0), i(1), i(2)); break;
            case VIEWPORT: glViewport(i(0), i(1), i(2), i(3)); break;

            case COPY_TEX_IMAGE2_D: context.reading(() -> glCopyTexImage2D(i(0), i(1), i(2), i(3), i(4), i(5), i(6), i(7))); break;
            case COPY_TEX_SUB_IMAGE2_D: context.reading(() -> glCopyTexSubImage2D(i(0), i(1), i(2), i(3), i(4), i(5), i(6), i(7))); break;
            case COPY_TEX_SUB_IMAGE3_D: context.reading(() -> glCopyTexSubImage3D(i(0), i(1), i(2), i(3), i(4), i(5), i(6), i(7), i(8))); break;
            case BLIT_FRAMEBUFFER: context.reading(() -> glBlitFramebuffer(i(0), i(1), i(2), i(3), i(4), i(5), i(6), i(7), i(8), i(9))); break;
            case READ_PIXELS_TO_BUFFER: context.reading(() -> glReadPixels(i(0), i(1), i(2), i(3), i(4), i(5), i(6))); break;
            case RENDERBUFFER_STORAGE: glRenderbufferStorage(i(0), i(1), i(2), i(3)); break;
            case RENDERBUFFER_STORAGE_MULTISAMPLE: glRenderbufferStorageMultisample(i(0), i(1), i(2), i(3), i(4)); break;
            case READ_BUFFER: glReadBuffer(context.part(GL_READ_FRAMEBUFFER, i(0), GL_BACK)); break;
            case COPY_BUFFER_SUB_DATA: glCopyBufferSubData(i(0), i(1), i(2), i(3), i(4)); break;
            case CLEAR_BUFFERFI: glClearBufferfi(i(0), i(1), f(2), i(3)); break;
            case CLEAR_BUFFERFV: glClearBufferfv(i(0), i(1), floats(2)); break;
            case CLEAR_BUFFERIV: glClearBufferiv(i(0), i(1), ints(2)); break;
            case CLEAR_BUFFERUIV: glClearBufferuiv(i(0), i(1), ints(2)); break;
            case TEX_STORAGE2_D: glTexStorage2D(i(0), i(1), i(2), i(3), i(4)); break;
            case TEX_STORAGE3_D: glTexStorage3D(i(0), i(1), i(2), i(3), i(4), i(5)); break;
            case PIXEL_STOREI:
                context.store.put(i(0), i(1));
                glPixelStorei(i(0), i(1));
                break;

            case DRAW_ARRAYS: glDrawArrays(i(0), i(1), i(2)); break;
            case DRAW_ARRAYS_INSTANCED: glDrawArraysInstanced(i(0), i(1), i(2), i(3)); break;
            case DRAW_ELEMENTS: glDrawElements(i(0), i(1), i(2), i(3)); break;
            case DRAW_ELEMENTS_INSTANCED: glDrawElementsInstanced(i(0), i(1), i(2), i(3), i(4)); break;
            case DRAW_RANGE_ELEMENTS: glDrawRangeElements(i(0), i(1), i(2), i(3), i(4), i(5)); break;

            case DISABLE_VERTEX_ATTRIB_ARRAY: glDisableVertexAttribArray(i(0)); break;
            case ENABLE_VERTEX_ATTRIB_ARRAY: glEnableVertexAttribArray(i(0)); break;
            case VERTEX_ATTRIB_DIVISOR: glVertexAttribDivisor(i(0), i(1)); break;
            case VERTEX_ATTRIB4F: glVertexAttrib4f(i(0), f(1), f(2), f(3), f(4)); break;
            case VERTEX_ATTRIB_I4I: glVertexAttribI4i(i(0), i(1), i(2), i(3), i(4)); break;
            case VERTEX_ATTRIB_I4UI: glVertexAttribI4ui(i(0), i(1), i(2), i(3), i(4)); break;
            case VERTEX_ATTRIB_POINTER: glVertexAttribPointer(i(0), i(1), i(2), is(3), i(4), i(5)); break;
            case VERTEX_ATTRIB_I_POINTER: glVertexAttribIPointer(i(0), i(1), i(2), i(3), i(4)); break;

            case UNIFORM_FLOATS: uniformFloats(i(0), i(1), i(2), floats(3)); break;
            case UNIFORM_INTS: uniformInts(i(0), i(1), i(2), ints(3)); break;
            case UNIFORM_UINTS: uniformUints(i(0), i(1), i(2), ints(3)); break;
            case UNIFORM_MATRIX: uniformMatrix(i(0), i(1) * 10 + i(2), i(3), is(4), floats(5)); break;
            case UNIFORM_BLOCK_BINDING: glUniformBlockBinding(name(0), i(1), i(2)); break;

            case BUFFER_SIZE: glBufferData(i(0), i(1), null, i(2)); break;
            case BUFFER_DATA: glBufferData(i(0), i(2), bytes(2), i(1)); break;
            case BUFFER_SUB_DATA: glBufferSubData(i(0), i(1), i(2), bytes(2)); break;
            case BIND_BUFFER: glBindBuffer(i(0), name(1)); break;
            case BIND_BUFFER_BASE: glBindBufferBase(i(0), i(1), name(2)); break;
            case BIND_BUFFER_RANGE: glBindBufferRange(i(0), i(1), name(2), i(3), i(4)); break;

            case BIND_FRAMEBUFFER: context.bindFramebuffer(i(0), i(1)); break;
            case BIND_RENDERBUFFER: glBindRenderbuffer(i(0), name(1)); break;
            case BIND_SAMPLER: glBindSampler(i(0), name(1)); break;
            case BIND_TEXTURE: glBindTexture(i(0), name(1)); break;
            case BIND_TRANSFORM_FEEDBACK: glBindTransformFeedback(GL_TRANSFORM_FEEDBACK, name(0)); break;
            case BIND_VERTEX_ARRAY: glBindVertexArray(name(0)); break;
            case FRAMEBUFFER_RENDERBUFFER: glFramebufferRenderbuffer(i(0), i(1), GL_RENDERBUFFER, name(2)); break;
            case FRAMEBUFFER_TEXTURE2_D: glFramebufferTexture2D(i(0), i(1), i(2), name(3), i(4)); break;
            case FRAMEBUFFER_TEXTURE_LAYER: glFramebufferTextureLayer(i(0), i(1), name(2), i(3), i(4)); break;
            case DRAW_BUFFERS: glDrawBuffers(i(0), context.parts(GL_DRAW_FRAMEBUFFER, list(1, i(0)), GL_BACK), 0); break;
            case INVALIDATE_FRAMEBUFFER: glInvalidateFramebuffer(i(0), i(1), context.parts(i(0), list(2, i(1)), GL_COLOR), 0); break;
            case INVALIDATE_SUB_FRAMEBUFFER: glInvalidateSubFramebuffer(i(0), i(5), context.parts(i(0), list(6, i(5)), GL_COLOR), 0, i(1), i(2), i(3), i(4)); break;

            case ATTACH_SHADER: glAttachShader(name(0), name(1)); break;
            case DETACH_SHADER: glDetachShader(name(0), name(1)); break;
            case BIND_ATTRIB_LOCATION: glBindAttribLocation(name(0), i(1), text(2)); break;
            case SHADER_SOURCE: glShaderSource(name(0), text(1)); break;
            case COMPILE_SHADER: glCompileShader(name(0)); break;
            case LINK_PROGRAM: glLinkProgram(name(0)); break;
            case USE_PROGRAM: glUseProgram(name(0)); break;
            case VALIDATE_PROGRAM: glValidateProgram(name(0)); break;

            case SAMPLER_PARAMETERF: glSamplerParameterf(name(0), i(1), f(2)); break;
            case SAMPLER_PARAMETERI: glSamplerParameteri(name(0), i(1), i(2)); break;
            case BEGIN_QUERY: glBeginQuery(i(0), name(1)); break;
            case END_QUERY: glEndQuery(i(0)); break;
            case FENCE_SYNC: context.fence(i(0)); break;
            case BEGIN_TRANSFORM_FEEDBACK: glBeginTransformFeedback(i(0)); break;
            case END_TRANSFORM_FEEDBACK: glEndTransformFeedback(); break;
            case PAUSE_TRANSFORM_FEEDBACK: glPauseTransformFeedback(); break;
            case RESUME_TRANSFORM_FEEDBACK: glResumeTransformFeedback(); break;
            case TRANSFORM_FEEDBACK_VARYINGS: {
                String[] varyings = new String[i(2)];
                for (int index = 0; index < varyings.length; index++) {
                    varyings[index] = text(3 + index);
                }
                glTransformFeedbackVaryings(name(0), varyings, i(1));
                break;
            }

            case UPLOAD: GlPixels.upload(context, ints, at, bytes(14), work.pictures); break;
            default: Log.e("Auwla", "WebGL was told something unknown: " + command);
        }
    }

    private static void uniformFloats(int place, int size, int count, FloatBuffer values) {
        switch (size) {
            case 1: glUniform1fv(place, count, values); break;
            case 2: glUniform2fv(place, count, values); break;
            case 3: glUniform3fv(place, count, values); break;
            default: glUniform4fv(place, count, values);
        }
    }

    private static void uniformInts(int place, int size, int count, IntBuffer values) {
        switch (size) {
            case 1: glUniform1iv(place, count, values); break;
            case 2: glUniform2iv(place, count, values); break;
            case 3: glUniform3iv(place, count, values); break;
            default: glUniform4iv(place, count, values);
        }
    }

    private static void uniformUints(int place, int size, int count, IntBuffer values) {
        switch (size) {
            case 1: glUniform1uiv(place, count, values); break;
            case 2: glUniform2uiv(place, count, values); break;
            case 3: glUniform3uiv(place, count, values); break;
            default: glUniform4uiv(place, count, values);
        }
    }

    /** `shape` has the columns and the rows: 23 for two columns of three. */
    private static void uniformMatrix(int place, int shape, int count, boolean isTransposed, FloatBuffer values) {
        switch (shape) {
            case 22: glUniformMatrix2fv(place, count, isTransposed, values); break;
            case 33: glUniformMatrix3fv(place, count, isTransposed, values); break;
            case 23: glUniformMatrix2x3fv(place, count, isTransposed, values); break;
            case 24: glUniformMatrix2x4fv(place, count, isTransposed, values); break;
            case 32: glUniformMatrix3x2fv(place, count, isTransposed, values); break;
            case 34: glUniformMatrix3x4fv(place, count, isTransposed, values); break;
            case 42: glUniformMatrix4x2fv(place, count, isTransposed, values); break;
            case 43: glUniformMatrix4x3fv(place, count, isTransposed, values); break;
            default: glUniformMatrix4fv(place, count, isTransposed, values);
        }
    }
}

package dev.auwla.host;

import android.graphics.Bitmap;
import android.graphics.ColorSpace;
import android.graphics.PixelFormat;
import android.hardware.HardwareBuffer;
import android.media.Image;
import android.media.ImageReader;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES30;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;

/**
 * One WebGL context: its own OpenGL ES 3, what the page made in it, and what it draws on. Only `GlThread` uses it.
 *
 * A frame becomes a picture that Android shows without taking it out of the graphics chip's memory, and the canvas's view
 * draws that as any other picture. So its corners, its place among other elements and its `opacity` are as CSS has them.
 *
 * Where it can, the page draws straight into that picture (`isDirect`): the chip smooths the edges as it goes, and nothing is
 * copied. Otherwise the canvas is a framebuffer of ours like any other, which is copied to the picture after the frame. That is
 * so when the page keeps what it drew, when its colours are yet to be multiplied by their alpha, before Android 10, and where
 * the chip does not offer just the canvas that the page asked for.
 */
final class GlContext {

    /** As many as smooth an edge well and cost little on a phone. */
    private static final int MOST_SAMPLES = 4;

    /** The pictures of the last frames, of which Android may still show the one before the last. */
    private static final int FRAMES_KEPT = 3;

    /** The kinds of things a page makes, as `elements/webgl/objects.ts` numbers them. */
    private static final int BUFFER = 0;
    private static final int FRAMEBUFFER = 1;
    private static final int PROGRAM = 2;
    private static final int RENDERBUFFER = 3;
    private static final int SHADER = 4;
    private static final int TEXTURE = 5;
    private static final int QUERY = 6;
    private static final int SAMPLER = 7;
    private static final int TRANSFORM_FEEDBACK = 8;
    private static final int VERTEX_ARRAY = 9;
    private static final int SYNC = 10;

    private static final int ROBUST_ACCESS = 0x30BF;

    /** The context that OpenGL's calls go to now. */
    private static GlContext entered;

    private final EGLDisplay display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
    private EGLConfig config;
    private EGLContext context = EGL14.EGL_NO_CONTEXT;
    /** What OpenGL draws on when nothing else is bound: the picture for the screen, or one pixel where there is none. */
    private EGLSurface surface = EGL14.EGL_NO_SURFACE;
    private String problem;

    private final CanvasPicture picture;
    private final Handler screen = new Handler(Looper.getMainLooper());
    private final boolean hasAlpha;
    private final boolean hasDepth;
    private final boolean hasStencil;
    private final boolean isMultiplied;
    private final boolean isKept;
    private int width;
    private int height;
    private int samples;

    /** Whether the page draws straight into the picture for the screen, which is OpenGL's own framebuffer, 0. */
    private boolean isDirect;
    /** What the page has switched on. */
    private boolean testsDepth;
    private boolean testsStencil;
    /** The canvas. */
    private int canvas;
    private int colors;
    private int depths;
    /** Its colours with one sample for each pixel where it has several. 0 until something has to read them. */
    private int whole;
    private int wholeColors;

    /** OpenGL's own names, by the numbers the page gives them. */
    private final Map<Integer, Integer> names = new HashMap<>();
    private final Map<Integer, Long> syncs = new HashMap<>();
    /** What the page draws on now and reads from, by its numbers. 0 is the canvas. */
    private int drawsOn;
    private int readsFrom;

    /** `pixelStorei`, as far as pixels that are given go by it. */
    final Map<Integer, Integer> store = new HashMap<>();
    /** An error of ours, which OpenGL would not say: 0 for none. */
    int error;

    private ImageReader reader;
    private final Deque<Image> images = new ArrayDeque<>();
    /** What draws a frame whose colours are not multiplied by their alpha, which Android asks for. */
    private int multiplier;
    /** Whether it has no canvas now, as the page shows it nowhere. */
    private boolean isResting;

    GlContext(CanvasPicture picture, double[] how) {
        this.picture = picture;
        this.width = (int) Math.max(1, how[0]);
        this.height = (int) Math.max(1, how[1]);
        this.hasAlpha = how[2] != 0;
        this.hasDepth = how[4] != 0;
        this.hasStencil = how[5] != 0;
        this.isMultiplied = how[6] != 0;
        this.isKept = how[7] != 0;
        this.samples = how[3] == 0 ? 0 : MOST_SAMPLES;
        begin(canBeDirect());
        if (problem != null && isDirect) {
            // It was offered and does not work.
            Log.w("Auwla", "WebGL draws on a framebuffer: " + problem);
            leave();
            problem = null;
            samples = how[3] == 0 ? 0 : MOST_SAMPLES;
            begin(false);
        }
    }

    private void begin(boolean mayBeDirect) {
        makeContext(mayBeDirect);
        if (problem != null) {
            return;
        }
        int[] most = new int[1];
        if (!isDirect) {
            GLES30.glGetIntegerv(GLES30.GL_MAX_SAMPLES, most, 0);
            samples = Math.min(samples, most[0]);
        }
        GLES30.glGetIntegerv(GLES30.GL_MAX_RENDERBUFFER_SIZE, most, 0);
        width = Math.min(width, most[0]);
        height = Math.min(height, most[0]);
        makeCanvas();
        if (isDirect && problem == null) {
            tryDirect();
        }
        GLES30.glViewport(0, 0, width, height);
        GLES30.glScissor(0, 0, width, height);
    }

    /**
     * See that what is drawn there can be read back, as not every system does all that it offers. This is done once for each
     * context, while the page waits for it anyway.
     */
    private void tryDirect() {
        ByteBuffer read = ByteBuffer.allocateDirect(4);
        GLES30.glClearColor(1, 0, 1, 1);
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT);
        GLES30.glClearColor(0, 0, 0, 0);
        readWhole();
        GLES30.glReadPixels(0, 0, 1, 1, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, read);
        bindAgain();
        dropWhole();
        if (GLES30.glGetError() != GLES30.GL_NO_ERROR || read.getInt(0) != 0xff00ffff) {
            problem = "what is drawn straight into a picture cannot be read.";
        }
        empty();
    }

    /** Why it cannot be used, or null. */
    String problem() {
        return problem;
    }

    private void makeContext(boolean mayBeDirect) {
        int[] version = new int[2];
        if (!EGL14.eglInitialize(display, version, 0, version, 1)) {
            problem = "this device has no OpenGL.";
            return;
        }
        config = mayBeDirect ? directConfig() : null;
        isDirect = config != null;
        if (!isDirect) {
            EGLConfig[] configs = configs(EGL14.EGL_ALPHA_SIZE, 8);
            if (configs.length == 0) {
                problem = "this device has no OpenGL ES 3.";
                return;
            }
            config = configs[0];
        }

        // Asked to be careful, OpenGL reads nothing past the end of a buffer: a page can ask for that by a mistake.
        String extensions = EGL14.eglQueryString(display, EGL14.EGL_EXTENSIONS);
        if (extensions != null && extensions.contains("EGL_EXT_create_context_robustness")) {
            context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, new int[] {EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, ROBUST_ACCESS, EGL14.EGL_TRUE, EGL14.EGL_NONE}, 0);
        }
        if (context == null || context.equals(EGL14.EGL_NO_CONTEXT)) {
            context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, new int[] {EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE}, 0);
        }
        if (context == null || context.equals(EGL14.EGL_NO_CONTEXT)) {
            context = EGL14.EGL_NO_CONTEXT;
            problem = "OpenGL ES 3 gave no context (" + EGL14.eglGetError() + ").";
            return;
        }
        surface = onePixel();
        makeCurrent();
    }

    /** What the phone can draw with eight bits for each colour, the best first. `more` is what else is asked, by name and value. */
    private EGLConfig[] configs(int... more) {
        int[] wanted = {
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, 0x40, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT | EGL14.EGL_PBUFFER_BIT,
        };
        int[] all = Arrays.copyOf(wanted, wanted.length + more.length + 1);
        System.arraycopy(more, 0, all, wanted.length, more.length);
        all[all.length - 1] = EGL14.EGL_NONE;
        EGLConfig[] configs = new EGLConfig[64];
        int[] found = new int[1];
        boolean isDone = EGL14.eglChooseConfig(display, all, 0, configs, 0, configs.length, found, 0);
        return Arrays.copyOf(configs, isDone ? found[0] : 0);
    }

    private boolean canBeDirect() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !isKept && !needsMultiplying();
    }

    /**
     * What draws a picture as the page asked for its canvas, or null. Few phones offer depths without a stencil, which is what
     * most pages ask for. So more than was asked is taken, and `enable` hides it.
     */
    private EGLConfig directConfig() {
        int fewest = samples == 0 ? 0 : 2;
        EGLConfig best = null;
        for (EGLConfig config : configs(EGL14.EGL_DEPTH_SIZE, hasDepth ? 24 : 0, EGL14.EGL_STENCIL_SIZE, hasStencil ? 8 : 0, EGL14.EGL_SAMPLES, fewest)) {
            int has = valueOf(config, EGL14.EGL_SAMPLES);
            boolean isIt = has <= samples && valueOf(config, EGL14.EGL_NATIVE_VISUAL_ID) == directFormat()
                && valueOf(config, EGL14.EGL_RED_SIZE) == 8 && valueOf(config, EGL14.EGL_ALPHA_SIZE) == (hasAlpha ? 8 : 0);
            if (isIt && (best == null || has > valueOf(best, EGL14.EGL_SAMPLES))) {
                best = config;
            }
        }
        if (best != null) {
            samples = valueOf(best, EGL14.EGL_SAMPLES);
        }
        return best;
    }

    private int valueOf(EGLConfig config, int name) {
        int[] value = new int[1];
        return EGL14.eglGetConfigAttrib(display, config, name, value, 0) ? value[0] : 0;
    }

    private int directFormat() {
        return hasAlpha ? PixelFormat.RGBA_8888 : PixelFormat.RGBX_8888;
    }

    private EGLSurface onePixel() {
        return EGL14.eglCreatePbufferSurface(display, config, new int[] {EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE}, 0);
    }

    private void makeCurrent() {
        EGL14.eglMakeCurrent(display, surface, surface, context);
        entered = this;
    }

    /** Have OpenGL's calls go to this one. */
    void enter() {
        if (entered != this) {
            makeCurrent();
        }
        if (isResting) {
            isResting = false;
            makeCanvas();
            bindAgain();
        }
    }

    boolean isResting() {
        return isResting;
    }

    /**
     * Let go of the canvas's own memory, which is most of what a context has, until the page does something with it again
     * (`enter`). There is nothing on the canvas after a frame, and its view goes on showing the last picture.
     */
    void rest() {
        dropCanvas();
        EGLSurface old = surface;
        surface = onePixel();
        makeCurrent();
        EGL14.eglDestroySurface(display, old);
        closeReaderLater();
        isResting = true;
    }

    // ---- The canvas ----------------------------------------------------------------------------

    /** Of another size, and empty. */
    void resize(int width, int height) {
        this.width = width;
        this.height = height;
        dropCanvas();
        makeCanvas();
        bindAgain();
    }

    private void dropCanvas() {
        dropWhole();
        GLES30.glDeleteFramebuffers(1, new int[] {canvas}, 0);
        GLES30.glDeleteRenderbuffers(2, new int[] {colors, depths}, 0);
        canvas = colors = depths = 0;
    }

    private void dropWhole() {
        GLES30.glDeleteFramebuffers(1, new int[] {whole}, 0);
        GLES30.glDeleteTextures(1, new int[] {wholeColors}, 0);
        whole = wholeColors = 0;
    }

    private void makeCanvas() {
        if (!isDirect) {
            makeFramebuffer();
        } else if (!openReader(directFormat())) {
            problem = "a picture of " + width + " × " + height + " could not be made.";
        }
        empty();
    }

    private void makeFramebuffer() {
        int[] bound = new int[1];
        GLES30.glGetIntegerv(GLES30.GL_RENDERBUFFER_BINDING, bound, 0);
        int[] made = new int[2];
        GLES30.glGenFramebuffers(1, made, 0);
        canvas = made[0];
        GLES30.glGenRenderbuffers(2, made, 0);
        colors = made[0];
        depths = made[1];

        int format = hasAlpha ? GLES30.GL_RGBA8 : GLES30.GL_RGB8;
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, canvas);
        GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, colors);
        GLES30.glRenderbufferStorageMultisample(GLES30.GL_RENDERBUFFER, samples, format, width, height);
        GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_RENDERBUFFER, colors);
        if (hasDepth || hasStencil) {
            GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, depths);
            GLES30.glRenderbufferStorageMultisample(GLES30.GL_RENDERBUFFER, samples, GLES30.GL_DEPTH24_STENCIL8, width, height);
            int place = hasDepth && hasStencil ? GLES30.GL_DEPTH_STENCIL_ATTACHMENT : hasDepth ? GLES30.GL_DEPTH_ATTACHMENT : GLES30.GL_STENCIL_ATTACHMENT;
            GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, place, GLES30.GL_RENDERBUFFER, depths);
        }
        GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, bound[0]);
        if (GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER) != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            problem = "a canvas of " + width + " × " + height + " could not be made.";
        }
    }

    /** Make `whole`. It is bound for drawing after this. */
    private void makeWhole() {
        int[] bound = new int[1];
        int[] made = new int[1];
        GLES30.glGetIntegerv(GLES30.GL_TEXTURE_BINDING_2D, bound, 0);
        GLES30.glGenTextures(1, made, 0);
        wholeColors = made[0];
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, wholeColors);
        GLES30.glTexStorage2D(GLES30.GL_TEXTURE_2D, 1, hasAlpha ? GLES30.GL_RGBA8 : GLES30.GL_RGB8, width, height);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_NEAREST);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_NEAREST);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, bound[0]);
        GLES30.glGenFramebuffers(1, made, 0);
        whole = made[0];
        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, whole);
        GLES30.glFramebufferTexture2D(GLES30.GL_DRAW_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, wholeColors, 0);
    }

    /** Whether the canvas has to be copied before it can be read or shown. */
    private boolean needsWhole() {
        return samples > 0 || needsMultiplying();
    }

    private boolean needsMultiplying() {
        return hasAlpha && !isMultiplied;
    }

    /** Take everything off the canvas, whatever the page has set. */
    private void empty() {
        boolean[] mask = new boolean[4];
        boolean[] depthMask = new boolean[1];
        int[] stencilMask = new int[1];
        GLES30.glGetBooleanv(GLES30.GL_COLOR_WRITEMASK, mask, 0);
        GLES30.glGetBooleanv(GLES30.GL_DEPTH_WRITEMASK, depthMask, 0);
        GLES30.glGetIntegerv(GLES30.GL_STENCIL_WRITEMASK, stencilMask, 0);
        boolean isCut = switchOff(GLES30.GL_SCISSOR_TEST);
        boolean isDiscarded = switchOff(GLES30.GL_RASTERIZER_DISCARD);
        GLES30.glColorMask(true, true, true, true);
        GLES30.glDepthMask(true);
        GLES30.glStencilMaskSeparate(GLES30.GL_FRONT, ~0);

        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, canvas);
        GLES30.glClearBufferfv(GLES30.GL_COLOR, 0, new float[] {0, 0, 0, hasAlpha ? 0 : 1}, 0);
        // Also those that nobody asked for: what is not emptied, the chip may load from memory for the next frame.
        if (hasDepth || hasStencil || isDirect) {
            GLES30.glClearBufferfi(GLES30.GL_DEPTH_STENCIL, 0, 1, 0);
        }

        GLES30.glColorMask(mask[0], mask[1], mask[2], mask[3]);
        GLES30.glDepthMask(depthMask[0]);
        GLES30.glStencilMaskSeparate(GLES30.GL_FRONT, stencilMask[0]);
        switchOn(GLES30.GL_SCISSOR_TEST, isCut);
        switchOn(GLES30.GL_RASTERIZER_DISCARD, isDiscarded);
    }

    private static boolean switchOff(int what) {
        boolean wasOn = GLES30.glIsEnabled(what);
        if (wasOn) {
            GLES30.glDisable(what);
        }
        return wasOn;
    }

    private static void switchOn(int what, boolean wasOn) {
        if (wasOn) {
            GLES30.glEnable(what);
        }
    }

    // ---- What the page made --------------------------------------------------------------------

    /** OpenGL's name for what the page knows by this number. 0 is none. */
    int name(int id) {
        Integer name = id == 0 ? null : names.get(id);
        return name == null ? 0 : name;
    }

    void make(int kind, int id, int more) {
        int[] made = new int[1];
        switch (kind) {
            case BUFFER: GLES30.glGenBuffers(1, made, 0); break;
            case FRAMEBUFFER: GLES30.glGenFramebuffers(1, made, 0); break;
            case PROGRAM: made[0] = GLES30.glCreateProgram(); break;
            case RENDERBUFFER: GLES30.glGenRenderbuffers(1, made, 0); break;
            case SHADER: made[0] = GLES30.glCreateShader(more); break;
            case TEXTURE: GLES30.glGenTextures(1, made, 0); break;
            case QUERY: GLES30.glGenQueries(1, made, 0); break;
            case SAMPLER: GLES30.glGenSamplers(1, made, 0); break;
            case TRANSFORM_FEEDBACK: GLES30.glGenTransformFeedbacks(1, made, 0); break;
            case VERTEX_ARRAY: GLES30.glGenVertexArrays(1, made, 0); break;
            default: return;
        }
        names.put(id, made[0]);
    }

    void drop(int kind, int id) {
        if (kind == SYNC) {
            Long sync = syncs.remove(id);
            if (sync != null) {
                GLES30.glDeleteSync(sync);
            }
            return;
        }
        int[] made = {name(id)};
        names.remove(id);
        switch (kind) {
            case BUFFER: GLES30.glDeleteBuffers(1, made, 0); break;
            case FRAMEBUFFER: GLES30.glDeleteFramebuffers(1, made, 0); break;
            case PROGRAM: GLES30.glDeleteProgram(made[0]); break;
            case RENDERBUFFER: GLES30.glDeleteRenderbuffers(1, made, 0); break;
            case SHADER: GLES30.glDeleteShader(made[0]); break;
            case TEXTURE: GLES30.glDeleteTextures(1, made, 0); break;
            case QUERY: GLES30.glDeleteQueries(1, made, 0); break;
            case SAMPLER: GLES30.glDeleteSamplers(1, made, 0); break;
            case TRANSFORM_FEEDBACK: GLES30.glDeleteTransformFeedbacks(1, made, 0); break;
            case VERTEX_ARRAY: GLES30.glDeleteVertexArrays(1, made, 0); break;
            default:
        }
    }

    void fence(int id) {
        syncs.put(id, GLES30.glFenceSync(GLES30.GL_SYNC_GPU_COMMANDS_COMPLETE, 0));
    }

    /** `clientWaitSync`. */
    int waitFor(int id, long nanoseconds) {
        Long sync = syncs.get(id);
        return sync == null ? GLES30.GL_WAIT_FAILED : GLES30.glClientWaitSync(sync, GLES30.GL_SYNC_FLUSH_COMMANDS_BIT, nanoseconds);
    }

    // ---- What is drawn on, and read from -------------------------------------------------------

    void bindFramebuffer(int target, int id) {
        if (target != GLES30.GL_READ_FRAMEBUFFER) {
            drawsOn = id;
        }
        if (target != GLES30.GL_DRAW_FRAMEBUFFER) {
            readsFrom = id;
        }
        GLES30.glBindFramebuffer(target, id == 0 ? canvas : name(id));
        testAgain();
    }

    /** `enable` and `disable`. What the page did not ask for its canvas to have does nothing while it draws there. */
    void enable(int what, boolean isOn) {
        if (what == GLES30.GL_DEPTH_TEST) {
            testsDepth = isOn;
        } else if (what == GLES30.GL_STENCIL_TEST) {
            testsStencil = isOn;
        }
        boolean isHidden = drawsOn == 0 && (what == GLES30.GL_DEPTH_TEST && !hasDepth || what == GLES30.GL_STENCIL_TEST && !hasStencil);
        if (isOn && !isHidden) {
            GLES30.glEnable(what);
        } else {
            GLES30.glDisable(what);
        }
    }

    /** The same after another framebuffer was bound. */
    private void testAgain() {
        if (!hasDepth && testsDepth) {
            enable(GLES30.GL_DEPTH_TEST, true);
        }
        if (!hasStencil && testsStencil) {
            enable(GLES30.GL_STENCIL_TEST, true);
        }
    }

    /** Whether the page switched it on, for one that OpenGL calls `isOn`. */
    boolean isEnabled(int what, boolean isOn) {
        return isOn || what == GLES30.GL_DEPTH_TEST && testsDepth || what == GLES30.GL_STENCIL_TEST && testsStencil;
    }

    private void bindAgain() {
        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, drawsOn == 0 ? canvas : name(drawsOn));
        GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, readsFrom == 0 ? canvas : name(readsFrom));
    }

    /**
     * What OpenGL calls this part of what the page draws on, or reads from. The page names the canvas's parts as a framebuffer
     * has them, and OpenGL's own framebuffer has other names. `colors` is the one for its colours: `GL_BACK`, or `GL_COLOR`.
     */
    int part(int target, int place, int colors) {
        if (!isDirect || (target == GLES30.GL_READ_FRAMEBUFFER ? readsFrom : drawsOn) != 0) {
            return place;
        }
        switch (place) {
            case GLES30.GL_COLOR_ATTACHMENT0: return colors;
            case GLES30.GL_DEPTH_ATTACHMENT: return GLES30.GL_DEPTH;
            case GLES30.GL_STENCIL_ATTACHMENT: return GLES30.GL_STENCIL;
            default: return place;
        }
    }

    int[] parts(int target, int[] places, int colors) {
        for (int index = 0; index < places.length; index++) {
            places[index] = part(target, places[index], colors);
        }
        return places;
    }

    /** Copy the canvas to where it has one sample for each pixel, if it is not so itself, and read from there. */
    private void readWhole() {
        GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, canvas);
        if (!needsWhole()) {
            return;
        }
        if (whole == 0) {
            makeWhole();
        }
        boolean isCut = switchOff(GLES30.GL_SCISSOR_TEST);
        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, whole);
        GLES30.glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GLES30.GL_COLOR_BUFFER_BIT, GLES30.GL_NEAREST);
        switchOn(GLES30.GL_SCISSOR_TEST, isCut);
        GLES30.glBindFramebuffer(GLES30.GL_READ_FRAMEBUFFER, whole);
    }

    /** Do what reads from where the page reads from. OpenGL reads from no canvas with several samples for each pixel. */
    void reading(Runnable read) {
        if (readsFrom == 0 && samples > 0) {
            readWhole();
            GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, drawsOn == 0 ? canvas : name(drawsOn));
            read.run();
            bindAgain();
        } else {
            read.run();
        }
    }

    // ---- On the screen -------------------------------------------------------------------------

    /** Show what is on the canvas. Then it is empty for the next frame, if the page did not ask to have it kept. */
    void show() {
        Bitmap frame = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? frame() : null;
        if (frame == null && !isDirect) {
            frame = pixels();
        }
        if (!isKept) {
            empty();
        }
        bindAgain();
        if (frame != null) {
            Bitmap shown = frame;
            screen.post(() -> picture.show(shown));
        }
    }

    /** What the frames become pictures by, with `surface` to draw them on. Whether that worked. */
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private boolean openReader(int format) {
        closeReader();
        reader = ImageReader.newInstance(width, height, format, FRAMES_KEPT + 1, HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE | HardwareBuffer.USAGE_GPU_COLOR_OUTPUT);
        EGLSurface next = EGL14.eglCreateWindowSurface(display, config, reader.getSurface(), new int[] {EGL14.EGL_NONE}, 0);
        if (next == null || next.equals(EGL14.EGL_NO_SURFACE)) {
            Log.e("Auwla", "WebGL has no picture for the screen (" + EGL14.eglGetError() + ").");
            return false;
        }
        EGLSurface old = surface;
        surface = next;
        makeCurrent();
        EGL14.eglDestroySurface(display, old);
        return true;
    }

    /** The canvas as a picture in the graphics chip's memory, or null when that did not work. */
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private Bitmap frame() {
        if (!isDirect && (reader == null || reader.getWidth() != width || reader.getHeight() != height) && !openReader(PixelFormat.RGBA_8888)) {
            return null;
        }
        if (!isKept) {
            // Nothing asks for the depths any more. The chip need not write them to memory.
            GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, canvas);
            int[] unneeded = isDirect ? new int[] {GLES30.GL_DEPTH, GLES30.GL_STENCIL} : new int[] {GLES30.GL_DEPTH_ATTACHMENT, GLES30.GL_STENCIL_ATTACHMENT};
            GLES30.glInvalidateFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, 2, unneeded, 0);
        }
        if (!isDirect) {
            copyToPicture();
        }
        // Android would draw the picture without waiting for what is still being drawn on it.
        GLES30.glFinish();
        EGL14.eglSwapBuffers(display, surface);

        while (images.size() >= FRAMES_KEPT) {
            images.poll().close();
        }
        Image image = reader.acquireNextImage();
        if (image == null) {
            return null;
        }
        images.add(image);
        try (HardwareBuffer buffer = image.getHardwareBuffer()) {
            return buffer == null ? null : Bitmap.wrapHardwareBuffer(buffer, ColorSpace.get(ColorSpace.Named.SRGB));
        }
    }

    private void copyToPicture() {
        readWhole();
        GLES30.glBindFramebuffer(GLES30.GL_DRAW_FRAMEBUFFER, 0);
        if (needsMultiplying()) {
            multiply();
        } else {
            boolean isCut = switchOff(GLES30.GL_SCISSOR_TEST);
            GLES30.glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GLES30.GL_COLOR_BUFFER_BIT, GLES30.GL_NEAREST);
            switchOn(GLES30.GL_SCISSOR_TEST, isCut);
        }
    }

    private void closeReader() {
        for (Image image : images) {
            image.close();
        }
        images.clear();
        if (reader != null) {
            reader.close();
            reader = null;
        }
    }

    /** Draw the canvas with its colours multiplied by their alpha. Whatever the page has set is as before after this. */
    private void multiply() {
        if (multiplier == 0) {
            multiplier = GLES30.glCreateProgram();
            attach(GLES30.GL_VERTEX_SHADER, "#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }");
            attach(GLES30.GL_FRAGMENT_SHADER, "#version 300 es\nprecision highp float; uniform sampler2D canvas; out vec4 color; void main() { color = texelFetch(canvas, ivec2(gl_FragCoord.xy), 0); color.rgb *= color.a; }");
            GLES30.glLinkProgram(multiplier);
        }
        int[] kept = new int[8];
        int[] viewport = new int[4];
        boolean[] mask = new boolean[4];
        GLES30.glGetIntegerv(GLES30.GL_CURRENT_PROGRAM, kept, 0);
        GLES30.glGetIntegerv(GLES30.GL_VERTEX_ARRAY_BINDING, kept, 1);
        GLES30.glGetIntegerv(GLES30.GL_ACTIVE_TEXTURE, kept, 2);
        GLES30.glGetIntegerv(GLES30.GL_VIEWPORT, viewport, 0);
        GLES30.glGetBooleanv(GLES30.GL_COLOR_WRITEMASK, mask, 0);
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0);
        GLES30.glGetIntegerv(GLES30.GL_TEXTURE_BINDING_2D, kept, 3);
        GLES30.glGetIntegerv(GLES30.GL_SAMPLER_BINDING, kept, 4);
        int[] switches = {GLES30.GL_BLEND, GLES30.GL_DEPTH_TEST, GLES30.GL_CULL_FACE, GLES30.GL_STENCIL_TEST, GLES30.GL_SCISSOR_TEST, GLES30.GL_RASTERIZER_DISCARD};
        boolean[] wereOn = new boolean[switches.length];
        for (int index = 0; index < switches.length; index++) {
            wereOn[index] = switchOff(switches[index]);
        }

        GLES30.glUseProgram(multiplier);
        GLES30.glBindVertexArray(0);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, wholeColors);
        GLES30.glBindSampler(0, 0);
        GLES30.glViewport(0, 0, width, height);
        GLES30.glColorMask(true, true, true, true);
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3);

        for (int index = 0; index < switches.length; index++) {
            switchOn(switches[index], wereOn[index]);
        }
        GLES30.glColorMask(mask[0], mask[1], mask[2], mask[3]);
        GLES30.glViewport(viewport[0], viewport[1], viewport[2], viewport[3]);
        GLES30.glBindSampler(0, kept[4]);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, kept[3]);
        GLES30.glActiveTexture(kept[2]);
        GLES30.glBindVertexArray(kept[1]);
        GLES30.glUseProgram(kept[0]);
    }

    private void attach(int stage, String source) {
        int shader = GLES30.glCreateShader(stage);
        GLES30.glShaderSource(shader, source);
        GLES30.glCompileShader(shader);
        GLES30.glAttachShader(multiplier, shader);
        GLES30.glDeleteShader(shader);
    }

    /** The canvas as a picture with pixels of its own, for the page to use, and for the screen before Android 10. */
    Bitmap pixels() {
        readWhole();
        int[] kept = new int[5];
        int[] names = {GLES30.GL_PACK_ALIGNMENT, GLES30.GL_PACK_ROW_LENGTH, GLES30.GL_PACK_SKIP_ROWS, GLES30.GL_PACK_SKIP_PIXELS};
        for (int index = 0; index < names.length; index++) {
            GLES30.glGetIntegerv(names[index], kept, index);
            GLES30.glPixelStorei(names[index], index == 0 ? 4 : 0);
        }
        GLES30.glGetIntegerv(GLES30.GL_PIXEL_PACK_BUFFER_BINDING, kept, 4);
        GLES30.glBindBuffer(GLES30.GL_PIXEL_PACK_BUFFER, 0);
        ByteBuffer read = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder());
        GLES30.glReadPixels(0, 0, width, height, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, read);
        GLES30.glBindBuffer(GLES30.GL_PIXEL_PACK_BUFFER, kept[4]);
        for (int index = 0; index < names.length; index++) {
            GLES30.glPixelStorei(names[index], kept[index]);
        }
        bindAgain();

        // OpenGL has the lowest row first, and a picture the highest.
        ByteBuffer turned = GlPixels.turned(read, width * 4, height);
        if (needsMultiplying()) {
            GlPixels.multiply(turned);
        }
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        bitmap.copyPixelsFromBuffer(turned);
        bitmap.setHasAlpha(hasAlpha);
        return bitmap;
    }

    /** Let go of everything. */
    void lose() {
        leave();
        names.clear();
        closeReaderLater();
    }

    /** Let go of OpenGL, and with it of all that was made there. */
    private void leave() {
        if (context != EGL14.EGL_NO_CONTEXT) {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            EGL14.eglDestroySurface(display, surface);
            EGL14.eglDestroyContext(display, context);
            context = EGL14.EGL_NO_CONTEXT;
        }
        entered = null;
    }

    /** The view may still show the last frame, and draws it before this is done. */
    private void closeReaderLater() {
        ImageReader last = reader;
        Image[] shown = images.toArray(new Image[0]);
        reader = null;
        images.clear();
        screen.postDelayed(() -> {
            Arrays.stream(shown).forEach(Image::close);
            if (last != null) {
                last.close();
            }
        }, 1000);
    }
}

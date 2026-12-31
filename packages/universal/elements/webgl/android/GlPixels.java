package dev.auwla.host;

import android.graphics.Bitmap;
import android.opengl.GLES30;
import android.util.Half;

import java.nio.Buffer;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.IntBuffer;
import java.util.Map;

/**
 * Puts pixels in a texture: the command `upload` of `elements/webgl/uploads.ts`, which says what each of its words is.
 *
 * What an app gives as numbers goes to OpenGL as it is, once it is sure that there are enough of them: OpenGL would read on.
 * A picture is first made the numbers that the texture's format asks for.
 */
final class GlPixels {

    private static final int PART = 1;
    private static final int DEEP = 2;
    private static final int TURNED = 4;
    private static final int MULTIPLIED = 8;
    private static final int COMPRESSED = 16;
    private static final int PICTURE = 32;
    private static final int COLORS = 64;
    private static final int BUFFER = 128;

    /** What `pixelStorei` says of how the numbers lie, which goes for those of an app and not for a picture's. */
    private static final int[] LAYOUT = {
        GLES30.GL_UNPACK_ALIGNMENT, GLES30.GL_UNPACK_ROW_LENGTH, GLES30.GL_UNPACK_SKIP_ROWS, GLES30.GL_UNPACK_SKIP_PIXELS,
        GLES30.GL_UNPACK_SKIP_IMAGES, GLES30.GL_UNPACK_IMAGE_HEIGHT,
    };

    private final GlContext context;
    private final int flags;
    private final int target;
    private final int level;
    private final int inside;
    private final int x;
    private final int y;
    private final int z;
    private int width;
    private int height;
    private final int depth;
    private final int format;
    private final int type;
    private final int more;

    /** `words` has the command's own, from `at` on. */
    private GlPixels(GlContext context, IntBuffer words, int at) {
        this.context = context;
        flags = words.get(at);
        target = words.get(at + 1);
        level = words.get(at + 2);
        inside = words.get(at + 3);
        x = words.get(at + 4);
        y = words.get(at + 5);
        z = words.get(at + 6);
        width = words.get(at + 7);
        height = words.get(at + 8);
        depth = words.get(at + 9);
        format = words.get(at + 10);
        type = words.get(at + 11);
        more = words.get(at + 13);
    }

    static void upload(GlContext context, IntBuffer words, int at, ByteBuffer bytes, PictureStore.Picture[] pictures) {
        GlPixels pixels = new GlPixels(context, words, at);
        int picture = words.get(at + 12);
        if (pixels.is(PICTURE)) {
            pixels.putPicture(pictures[picture]);
        } else if (pixels.is(COLORS)) {
            pixels.putColors(tight(bytes, pixels.more, pixels.width, pixels.height), false);
        } else {
            pixels.putNumbers(bytes);
        }
    }

    private boolean is(int flag) {
        return (flags & flag) != 0;
    }

    // ---- To OpenGL -----------------------------------------------------------------------------

    private void put(Buffer pixels) {
        if (is(COMPRESSED)) {
            putCompressed(pixels);
        } else if (is(DEEP) && is(PART)) {
            GLES30.glTexSubImage3D(target, level, x, y, z, width, height, depth, format, type, pixels);
        } else if (is(DEEP)) {
            GLES30.glTexImage3D(target, level, inside, width, height, depth, 0, format, type, pixels);
        } else if (is(PART)) {
            GLES30.glTexSubImage2D(target, level, x, y, width, height, format, type, pixels);
        } else {
            GLES30.glTexImage2D(target, level, inside, width, height, 0, format, type, pixels);
        }
    }

    private void putCompressed(Buffer pixels) {
        int size = pixels.remaining();
        if (is(DEEP) && is(PART)) {
            GLES30.glCompressedTexSubImage3D(target, level, x, y, z, width, height, depth, format, size, pixels);
        } else if (is(DEEP)) {
            GLES30.glCompressedTexImage3D(target, level, inside, width, height, depth, 0, size, pixels);
        } else if (is(PART)) {
            GLES30.glCompressedTexSubImage2D(target, level, x, y, width, height, format, size, pixels);
        } else {
            GLES30.glCompressedTexImage2D(target, level, inside, width, height, 0, size, pixels);
        }
    }

    /** The same from the buffer bound for pixels, from the place `more` in it. Android's OpenGL has this for a texture without a depth only from the start. */
    private void putFromBuffer() {
        if (is(COMPRESSED)) {
            if (is(DEEP) && is(PART)) {
                GLES30.glCompressedTexSubImage3D(target, level, x, y, z, width, height, depth, format, type, more);
            } else if (is(DEEP)) {
                GLES30.glCompressedTexImage3D(target, level, inside, width, height, depth, 0, type, more);
            } else {
                context.error = GLES30.GL_INVALID_OPERATION;
            }
        } else if (is(DEEP) && is(PART)) {
            GLES30.glTexSubImage3D(target, level, x, y, z, width, height, depth, format, type, more);
        } else if (is(DEEP)) {
            GLES30.glTexImage3D(target, level, inside, width, height, depth, 0, format, type, more);
        } else if (more == 0) {
            put(null);
        } else {
            context.error = GLES30.GL_INVALID_OPERATION;
        }
    }

    private void putNumbers(ByteBuffer bytes) {
        if (is(BUFFER)) {
            putFromBuffer();
            return;
        }
        if (is(COMPRESSED)) {
            put(bytes);
            return;
        }
        if (bytes.remaining() == 0) {
            if (!is(PART)) {
                put(null);
            }
            return;
        }

        int each = bytesFor(format, type);
        int alignment = stored(GLES30.GL_UNPACK_ALIGNMENT, 4);
        int across = stored(GLES30.GL_UNPACK_ROW_LENGTH, 0) > 0 ? stored(GLES30.GL_UNPACK_ROW_LENGTH, 0) : width;
        long row = ((long) across * each + alignment - 1) / alignment * alignment;
        long rows = is(DEEP) && stored(GLES30.GL_UNPACK_IMAGE_HEIGHT, 0) > 0 ? stored(GLES30.GL_UNPACK_IMAGE_HEIGHT, 0) : height;
        long first = (is(DEEP) ? stored(GLES30.GL_UNPACK_SKIP_IMAGES, 0) * rows * row : 0)
            + stored(GLES30.GL_UNPACK_SKIP_ROWS, 0) * row + (long) stored(GLES30.GL_UNPACK_SKIP_PIXELS, 0) * each;
        long needed = width == 0 || height == 0 || depth == 0 ? 0 : first + (depth - 1) * rows * row + (height - 1) * row + (long) width * each;
        if (needed > bytes.remaining()) {
            context.error = GLES30.GL_INVALID_OPERATION;
            return;
        }
        if (is(DEEP) || (!is(TURNED) && !is(MULTIPLIED))) {
            put(bytes);
            return;
        }

        // Row by row, without what lies between them.
        int size = width * each;
        ByteBuffer rework = make(size * height);
        for (int line = 0; line < height; line++) {
            int from = (int) (bytes.position() + first + (is(TURNED) ? height - 1 - line : line) * row);
            ByteBuffer part = bytes.duplicate();
            part.limit(from + size).position(from);
            rework.put(part);
        }
        rework.rewind();
        if (is(MULTIPLIED) && format == GLES30.GL_RGBA && type == GLES30.GL_UNSIGNED_BYTE) {
            multiply(rework);
        }
        putTight(rework);
    }

    /** Put numbers that lie one after the other, whatever `pixelStorei` says. */
    private void putTight(ByteBuffer pixels) {
        int[] bound = new int[1];
        GLES30.glGetIntegerv(GLES30.GL_PIXEL_UNPACK_BUFFER_BINDING, bound, 0);
        GLES30.glBindBuffer(GLES30.GL_PIXEL_UNPACK_BUFFER, 0);
        for (int name : LAYOUT) {
            GLES30.glPixelStorei(name, name == GLES30.GL_UNPACK_ALIGNMENT ? 1 : 0);
        }
        put(pixels);
        for (int name : LAYOUT) {
            GLES30.glPixelStorei(name, stored(name, name == GLES30.GL_UNPACK_ALIGNMENT ? 4 : 0));
        }
        GLES30.glBindBuffer(GLES30.GL_PIXEL_UNPACK_BUFFER, bound[0]);
    }

    private int stored(int name, int first) {
        Map<Integer, Integer> store = context.store;
        Integer value = store.get(name);
        return value == null ? first : value;
    }

    /** How many bytes one pixel has. */
    static int bytesFor(int format, int type) {
        switch (type) {
            case GLES30.GL_UNSIGNED_SHORT_5_6_5:
            case GLES30.GL_UNSIGNED_SHORT_4_4_4_4:
            case GLES30.GL_UNSIGNED_SHORT_5_5_5_1:
                return 2;
            case GLES30.GL_UNSIGNED_INT_2_10_10_10_REV:
            case GLES30.GL_UNSIGNED_INT_10F_11F_11F_REV:
            case GLES30.GL_UNSIGNED_INT_5_9_9_9_REV:
            case GLES30.GL_UNSIGNED_INT_24_8:
                return 4;
            case GLES30.GL_FLOAT_32_UNSIGNED_INT_24_8_REV:
                return 8;
            case GLES30.GL_UNSIGNED_BYTE:
            case GLES30.GL_BYTE:
                return numbersIn(format);
            case GLES30.GL_UNSIGNED_SHORT:
            case GLES30.GL_SHORT:
            case GLES30.GL_HALF_FLOAT:
                return 2 * numbersIn(format);
            default:
                return 4 * numbersIn(format);
        }
    }

    private static int numbersIn(int format) {
        switch (format) {
            case GLES30.GL_RGBA:
            case GLES30.GL_RGBA_INTEGER:
                return 4;
            case GLES30.GL_RGB:
            case GLES30.GL_RGB_INTEGER:
                return 3;
            case GLES30.GL_RG:
            case GLES30.GL_RG_INTEGER:
            case GLES30.GL_LUMINANCE_ALPHA:
                return 2;
            default:
                return 1;
        }
    }

    // ---- Pictures ------------------------------------------------------------------------------

    private void putPicture(PictureStore.Picture picture) {
        if (picture == null) {
            // It could not be loaded. An empty texture is drawn as nothing, and one that was never given a size as black.
            if (!is(PART)) {
                width = Math.max(1, width);
                height = Math.max(1, height);
                putColors(make(width * height * 4), true);
            }
            return;
        }
        if (width < 0 || height < 0) {
            width = picture.width;
            height = picture.height;
        }
        Bitmap bitmap = picture.bitmap;
        if (bitmap.getWidth() != picture.width || bitmap.getHeight() != picture.height) {
            // One too large to be kept whole. The app counts with the size it has.
            bitmap = Bitmap.createScaledBitmap(bitmap, picture.width, picture.height, true);
        }
        if (bitmap.getConfig() != Bitmap.Config.ARGB_8888) {
            bitmap = bitmap.copy(Bitmap.Config.ARGB_8888, false);
        }

        // Android has the colours multiplied by their alpha, and WebGL not, unless the app asks for it.
        boolean asItIs = is(MULTIPLIED) || !bitmap.hasAlpha();
        ByteBuffer colors = make(bitmap.getWidth() * bitmap.getHeight() * 4);
        if (asItIs) {
            bitmap.copyPixelsToBuffer(colors);
        } else {
            int[] all = new int[bitmap.getWidth() * bitmap.getHeight()];
            bitmap.getPixels(all, 0, bitmap.getWidth(), 0, 0, bitmap.getWidth(), bitmap.getHeight());
            for (int index = 0; index < all.length; index++) {
                int color = all[index];
                all[index] = (color & 0xff00ff00) | ((color >> 16) & 0xff) | ((color & 0xff) << 16);
            }
            colors.asIntBuffer().put(all);
        }
        colors.rewind();
        putColors(tight(colors, bitmap.getWidth(), width, height), asItIs);
    }

    /** Red, green, blue and alpha, row after row. `isMultiplied` when that is done already, or changes nothing. */
    private void putColors(ByteBuffer colors, boolean isMultiplied) {
        if (is(MULTIPLIED) && !isMultiplied) {
            multiply(colors);
        }
        ByteBuffer pixels = is(TURNED) ? turned(colors, width * 4, height) : colors;
        putTight(format == GLES30.GL_RGBA && type == GLES30.GL_UNSIGNED_BYTE ? pixels : inFormat(pixels));
    }

    /** The colours as this texture's format has them. */
    private ByteBuffer inFormat(ByteBuffer colors) {
        int count = width * height;
        int[] taken = format == GLES30.GL_LUMINANCE_ALPHA ? new int[] {0, 3} : format == GLES30.GL_ALPHA ? new int[] {3} : new int[] {0, 1, 2, 3};
        int numbers = numbersIn(format);
        ByteBuffer pixels = make(count * bytesFor(format, type));
        int[] color = new int[4];
        for (int index = 0; index < count; index++) {
            for (int part = 0; part < 4; part++) {
                color[part] = colors.get(index * 4 + part) & 0xff;
            }
            switch (type) {
                case GLES30.GL_UNSIGNED_SHORT_5_6_5:
                    pixels.putShort((short) (color[0] >> 3 << 11 | color[1] >> 2 << 5 | color[2] >> 3));
                    break;
                case GLES30.GL_UNSIGNED_SHORT_4_4_4_4:
                    pixels.putShort((short) (color[0] >> 4 << 12 | color[1] >> 4 << 8 | color[2] >> 4 << 4 | color[3] >> 4));
                    break;
                case GLES30.GL_UNSIGNED_SHORT_5_5_5_1:
                    pixels.putShort((short) (color[0] >> 3 << 11 | color[1] >> 3 << 6 | color[2] >> 3 << 1 | color[3] >> 7));
                    break;
                default:
                    for (int part = 0; part < numbers; part++) {
                        int value = color[taken[part]];
                        if (type == GLES30.GL_FLOAT) {
                            pixels.putFloat(value / 255f);
                        } else if (type == GLES30.GL_HALF_FLOAT) {
                            pixels.putShort(Half.toHalf(value / 255f));
                        } else {
                            pixels.put((byte) value);
                        }
                    }
            }
        }
        pixels.rewind();
        return pixels;
    }

    // ---- Rows of bytes -------------------------------------------------------------------------

    private static ByteBuffer make(int size) {
        return ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder());
    }

    /** The first `width` colours of the first `height` rows, of rows that have `across` of them. */
    private static ByteBuffer tight(ByteBuffer colors, int across, int width, int height) {
        ByteBuffer found = make(width * height * 4);
        int first = colors.position();
        int rows = Math.min(height, across == 0 ? 0 : colors.remaining() / (across * 4));
        int size = Math.min(width, across) * 4;
        for (int row = 0; row < rows; row++) {
            ByteBuffer part = colors.duplicate();
            int from = first + row * across * 4;
            part.limit(from + size).position(from);
            found.position(row * width * 4);
            found.put(part);
        }
        found.rewind();
        return found;
    }

    /** The rows from the last to the first. */
    static ByteBuffer turned(ByteBuffer pixels, int row, int rows) {
        ByteBuffer turned = make(row * rows);
        for (int index = rows - 1; index >= 0; index--) {
            ByteBuffer part = pixels.duplicate();
            part.limit((index + 1) * row).position(index * row);
            turned.put(part);
        }
        turned.rewind();
        return turned;
    }

    /** Multiply each colour by its alpha. */
    static void multiply(ByteBuffer colors) {
        for (int at = 0; at + 3 < colors.limit(); at += 4) {
            int alpha = colors.get(at + 3) & 0xff;
            if (alpha != 255) {
                for (int part = at; part < at + 3; part++) {
                    colors.put(part, (byte) (((colors.get(part) & 0xff) * alpha + 127) / 255));
                }
            }
        }
    }
}

package dev.auwla.host;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.lang.ref.SoftReference;
import java.util.HashMap;
import java.util.Map;

/**
 * The pictures that a `<canvas>` can draw, by the names the page gives them (`elements/canvas/pictures.ts`): files that
 * were loaded (`apis/pictures/`), and what was on another canvas (`CanvasPicture`).
 *
 * Of a file its bytes are kept, and its pixels only while the phone has the memory: they are read again when needed.
 */
final class PictureStore {

    /** The one of this app. */
    static final PictureStore ALL = new PictureStore();

    /** The most pixels a file is read into. A photo of a phone has several times that, which no app gets the memory for. */
    private static final long MOST_PIXELS = 8_000_000;

    /** A picture ready to be drawn. Its bitmap may have fewer pixels than the picture. */
    static final class Picture {
        final Bitmap bitmap;
        final int width;
        final int height;

        Picture(Bitmap bitmap, int width, int height) {
            this.bitmap = bitmap;
            this.width = width;
            this.height = height;
        }
    }

    private static final class Entry {
        /** The file, or null for one that is only pixels. */
        byte[] file;
        int turn;
        int width;
        int height;
        /** The pixels of one without a file. */
        Bitmap own;
        SoftReference<Bitmap> read;
        /** It made half as large, and that half as large again, this many times: as it was drawn last. */
        int halves;
        SoftReference<Bitmap> smaller;
    }

    private final Map<String, Entry> entries = new HashMap<>();

    /** Keep the picture in `file`, and give its size. Called beside the screen's own thread. */
    Picture keep(String id, byte[] file) throws IOException {
        BitmapFactory.Options about = new BitmapFactory.Options();
        about.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(file, 0, file.length, about);
        if (about.outWidth <= 0 || about.outHeight <= 0) {
            throw new IOException("it is no picture that Android can read.");
        }

        Entry entry = new Entry();
        entry.file = file;
        entry.turn = turnOf(file);
        boolean isOnItsSide = entry.turn >= ExifInterface.ORIENTATION_TRANSPOSE;
        entry.width = isOnItsSide ? about.outHeight : about.outWidth;
        entry.height = isOnItsSide ? about.outWidth : about.outHeight;
        Bitmap bitmap = read(entry);
        entry.read = new SoftReference<>(bitmap);
        synchronized (this) {
            entries.put(id, entry);
        }
        return new Picture(bitmap, entry.width, entry.height);
    }

    /** Keep these pixels, which nobody changes any more. */
    synchronized void keep(String id, Bitmap bitmap) {
        Entry entry = new Entry();
        entry.own = bitmap;
        entry.width = bitmap.getWidth();
        entry.height = bitmap.getHeight();
        entries.put(id, entry);
    }

    /**
     * The picture with this name, or null. `step` is how many of its pixels lie between two that are drawn. Android looks
     * only at the nearest four for each, so of a picture made much smaller it is given one with half the pixels, or less.
     */
    synchronized Picture get(String id, float step) {
        Entry entry = entries.get(id);
        if (entry == null) {
            return null;
        }
        Bitmap bitmap = entry.own != null ? entry.own : entry.read.get();
        if (bitmap == null) {
            try {
                bitmap = read(entry);
            } catch (IOException error) {
                return null;
            }
            entry.read = new SoftReference<>(bitmap);
        }

        int halves = 0;
        for (float left = step * bitmap.getWidth() / entry.width; left >= 2 && (bitmap.getWidth() >> (halves + 1)) > 0 && (bitmap.getHeight() >> (halves + 1)) > 0; left /= 2) {
            halves++;
        }
        if (halves == 0) {
            return new Picture(bitmap, entry.width, entry.height);
        }
        Bitmap smaller = entry.smaller == null || entry.halves != halves ? null : entry.smaller.get();
        if (smaller == null) {
            smaller = bitmap;
            for (int half = 0; half < halves; half++) {
                smaller = Bitmap.createScaledBitmap(smaller, smaller.getWidth() / 2, smaller.getHeight() / 2, true);
            }
            entry.halves = halves;
            entry.smaller = new SoftReference<>(smaller);
        }
        return new Picture(smaller, entry.width, entry.height);
    }

    synchronized void drop(String id) {
        entries.remove(id);
    }

    /** The page has gone, and all its names with it. */
    synchronized void clear() {
        entries.clear();
    }

    // ---- Reading a file ------------------------------------------------------------------------

    private static Bitmap read(Entry entry) throws IOException {
        BitmapFactory.Options how = new BitmapFactory.Options();
        how.inSampleSize = 1;
        while ((long) entry.width * entry.height / ((long) how.inSampleSize * how.inSampleSize) > MOST_PIXELS) {
            how.inSampleSize *= 2;
        }
        Bitmap bitmap = BitmapFactory.decodeByteArray(entry.file, 0, entry.file.length, how);
        if (bitmap == null) {
            throw new IOException("the picture is damaged.");
        }
        Matrix upright = upright(entry.turn);
        return upright.isIdentity() ? bitmap : Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), upright, true);
    }

    /** How the camera was held. A browser shows such a photo the right way up, and Android leaves that to the app. */
    private static int turnOf(byte[] file) {
        try {
            return new ExifInterface(new ByteArrayInputStream(file)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (IOException | RuntimeException error) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    private static Matrix upright(int turn) {
        Matrix matrix = new Matrix();
        switch (turn) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                matrix.setScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_180:
                matrix.setRotate(180);
                break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                matrix.setScale(1, -1);
                break;
            case ExifInterface.ORIENTATION_TRANSPOSE:
                matrix.setRotate(90);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_90:
                matrix.setRotate(90);
                break;
            case ExifInterface.ORIENTATION_TRANSVERSE:
                matrix.setRotate(-90);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_270:
                matrix.setRotate(-90);
                break;
            default:
        }
        return matrix;
    }
}

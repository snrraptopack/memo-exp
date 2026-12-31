package dev.auwla.host;

import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.BlendMode;
import android.graphics.BlurMaskFilter;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import android.view.View;

import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.text.TypefaceCache;

import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * What is on a `<canvas>`, as pixels, and what draws there: Android's own canvas. It is told what to draw by lines of text,
 * which `elements/canvas/android-lines.ts` writes and describes.
 */
final class CanvasPicture {

    /** More pixels than any phone could show, and more memory than an app gets. */
    private static final long MOST_PIXELS = 64_000_000;

    /** The smallest blur Android takes for a shadow: without any it draws none. */
    private static final float SHARP = 0.01f;

    /** Beyond any canvas. */
    private static final float FAR = 100_000;

    private final LynxContext context;

    /** Null for a canvas without a size. */
    private Bitmap bitmap;
    private Canvas canvas;

    /** Those that show it, as long as they are there. */
    private final Set<View> views = Collections.newSetFromMap(new WeakHashMap<>());

    CanvasPicture(LynxContext context) {
        this.context = context;
    }

    Bitmap bitmap() {
        return bitmap;
    }

    /** Have `view` drawn again each time this changes. */
    void showIn(View view) {
        views.add(view);
        view.invalidate();
    }

    /** Have this on it, which was drawn elsewhere: with WebGL. */
    void show(Bitmap drawn) {
        bitmap = drawn;
        canvas = null;
        for (View view : views) {
            view.invalidate();
        }
    }

    void draw(String lines) {
        for (View view : views) {
            view.invalidate();
        }
        for (String line : lines.split("\n")) {
            // The last parts may be empty, and still count.
            String[] parts = line.split(";", -1);
            if (parts[0].equals("z")) {
                begin(Integer.parseInt(parts[1]), Integer.parseInt(parts[2]));
            } else if (bitmap != null) {
                drawLine(parts);
            }
        }
    }

    private void begin(int width, int height) {
        bitmap = null;
        canvas = null;
        if ((long) width * height > MOST_PIXELS) {
            Log.e("Auwla", "A <canvas> of " + width + " × " + height + " is too large for a phone, so it stays empty.");
        } else if (width > 0 && height > 0) {
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            canvas = new Canvas(bitmap);
        }
    }

    private void drawLine(String[] parts) {
        switch (parts[0]) {
            case "e":
                bitmap.eraseColor(Color.TRANSPARENT);
                break;
            case "b": {
                float x = number(parts[1]);
                float y = number(parts[2]);
                Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
                paint.setColor(color(parts[5]));
                canvas.drawRect(x, y, x + number(parts[3]), y + number(parts[4]), paint);
                break;
            }
            case "p":
                putPixels(Integer.parseInt(parts[1]), Integer.parseInt(parts[2]), Integer.parseInt(parts[3]), Integer.parseInt(parts[4]), parts[5]);
                break;
            case "s": {
                Path path = path(parts[9]);
                path.setFillType(rule(parts[8]));
                Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
                setPen(paint, parts[7]);
                mix(parts, paint, () -> canvas.drawPath(path, paint));
                break;
            }
            case "w":
                drawWords(parts);
                break;
            case "i":
                drawPicture(parts);
                break;
            default:
                Log.e("Auwla", "A <canvas> was told to draw something unknown: " + parts[0]);
        }
    }

    /** `i;<look>;smooth;name;x;y;width;height;x;y;width;height`: a part of a picture, and the box it goes in. */
    private void drawPicture(String[] parts) {
        RectF from = new RectF(number(parts[9]), number(parts[10]), number(parts[9]) + number(parts[11]), number(parts[10]) + number(parts[12]));
        RectF to = new RectF(number(parts[13]), number(parts[14]), number(parts[13]) + number(parts[15]), number(parts[14]) + number(parts[16]));
        boolean isSmooth = parts[7].equals("1");
        float wide = matrix(parts[1]).mapRadius(1) * to.width() / from.width();
        PictureStore.Picture picture = PictureStore.ALL.get(parts[8], isSmooth && wide > 0 ? 1 / wide : 1);
        if (picture == null) {
            return;
        }

        // Its bitmap may have fewer pixels than the picture.
        Matrix place = new Matrix();
        place.setRectToRect(from, to, Matrix.ScaleToFit.FILL);
        place.preScale((float) picture.width / picture.bitmap.getWidth(), (float) picture.height / picture.bitmap.getHeight());
        boolean isWhole = from.left == 0 && from.top == 0 && from.width() == picture.width && from.height() == picture.height;
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setFilterBitmap(isSmooth);
        PictureDrawing drawing = (on, with) -> {
            int before = on.save();
            if (!isWhole) {
                on.clipRect(to);
            }
            on.drawBitmap(picture.bitmap, place, with);
            on.restoreToCount(before);
        };

        if (!parts[5].isEmpty()) {
            Paint plain = new Paint(paint);
            plain.setAlpha(Math.round(255 * number(parts[3])));
            shadeOf(parts, (on, with) -> drawing.draw(on, plain));
            // Android makes the shadow of a picture that of its box, whatever is transparent in it.
            parts[5] = "";
        }
        mix(parts, paint, () -> drawing.draw(canvas, paint));
    }

    private interface PictureDrawing {
        void draw(Canvas on, Paint with);
    }

    /** The shadow of a drawing: all of it in one colour, made soft, and beside it. */
    private void shadeOf(String[] parts, PictureDrawing drawing) {
        String[] shadow = parts[5].split(",");
        float blur = number(shadow[1]);
        // Also what lies beside the canvas throws one on it.
        int reach = (int) Math.ceil(blur * 1.5) + 1;
        Bitmap apart = Bitmap.createBitmap(bitmap.getWidth() + 2 * reach, bitmap.getHeight() + 2 * reach, Bitmap.Config.ARGB_8888);
        Canvas on = new Canvas(apart);
        on.translate(reach + number(shadow[2]), reach + number(shadow[3]));
        on.concat(matrix(parts[1]));
        drawing.draw(on, null);

        Paint soft = new Paint();
        if (blur > 0) {
            soft.setMaskFilter(new BlurMaskFilter(radiusOf(blur), BlurMaskFilter.Blur.NORMAL));
        }
        int[] moved = new int[2];
        Bitmap shade = apart.extractAlpha(soft, moved);
        // As the drawing itself is mixed in, but in its place on the canvas, and in the one colour.
        String[] look = parts.clone();
        look[1] = "";
        look[3] = "1";
        look[4] = shadow[0];
        look[5] = "";
        Paint paint = new Paint();
        mix(look, paint, () -> canvas.drawBitmap(shade, moved[0] - reach, moved[1] - reach, paint));
    }

    private void drawWords(String[] parts) {
        String text = Uri.decode(parts[17]);
        Paint pen = letters(context, number(parts[11]), Integer.parseInt(parts[12]), parts[13].equals("1"), Uri.decode(parts[16]));
        setPen(pen, parts[7]);

        float width = pen.measureText(text);
        if (!parts[10].isEmpty() && width > number(parts[10])) {
            // Narrower letters, as a browser squeezes them.
            pen.setTextScaleX(number(parts[10]) / width);
            width = number(parts[10]);
        }
        float x = number(parts[8]) - width * partBefore(parts[14]);
        float y = number(parts[9]) + baseline(parts[15], pen.getFontMetrics());
        mix(parts, pen, () -> canvas.drawText(text, x, y, pen));
    }

    /** How much of the words stands before the point they are drawn at. */
    private static float partBefore(String align) {
        switch (align) {
            case "center":
                return 0.5f;
            case "right":
            case "end":
                return 1;
            default:
                return 0;
        }
    }

    /** How far the line that the letters stand on is below the point they are drawn at. */
    private static float baseline(String baseline, Paint.FontMetrics metrics) {
        switch (baseline) {
            case "top":
                return -metrics.ascent;
            case "hanging":
                return -metrics.ascent * 0.8f;
            case "middle":
                return -(metrics.ascent + metrics.descent) / 2;
            case "ideographic":
            case "bottom":
                return -metrics.descent;
            default:
                return 0;
        }
    }

    /** What letters of this font are drawn and measured with. The families are asked for as they are for any text of the page. */
    static Paint letters(LynxContext context, float size, int weight, boolean isItalic, String families) {
        Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        pen.setTextSize(size);
        int style = (weight >= 600 ? Typeface.BOLD : Typeface.NORMAL) | (isItalic ? Typeface.ITALIC : Typeface.NORMAL);
        Typeface family = TypefaceCache.getTypeface(context, families, style);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pen.setTypeface(Typeface.create(family, weight, isItalic));
        } else {
            pen.setTypeface(Typeface.create(family, style));
        }
        // A font with all weights draws the asked one itself, in its cut for text, as `USUAL_PLACES` has it in
        // `apis/letters/font-weights.js`. Any other font passes over what it has not.
        pen.setFontVariationSettings("'wght' " + weight + ", 'opsz' 14, 'wdth' 100");
        return pen;
    }

    // ---- How something is put on what is there -------------------------------------------------

    /** Draw with the look in `parts`: `matrix;mix;alpha;style;shadow;clips`, from the second part on. */
    private void mix(String[] parts, Paint paint, Runnable drawing) {
        Matrix matrix = matrix(parts[1]);
        setStyle(paint, parts[4], number(parts[3]));
        setShadow(paint, parts[5], matrix);

        int before = canvas.save();
        if (!parts[6].isEmpty()) {
            for (String clip : parts[6].split("\\|")) {
                int end = clip.indexOf(' ');
                Path path = path(clip.substring(end + 1));
                path.setFillType(rule(clip.substring(0, end)));
                canvas.clipPath(path);
            }
        }
        if (takesAwayAround(parts[2])) {
            // These also change where nothing is drawn. So it is drawn apart, and then all of that is put on the canvas.
            Paint whole = new Paint();
            setMix(whole, parts[2]);
            canvas.saveLayer(null, whole);
        } else {
            setMix(paint, parts[2]);
        }
        canvas.concat(matrix);
        if (parts[4].startsWith("pattern")) {
            stayWithin(parts[4].split(","));
        }
        drawing.run();
        canvas.restoreToCount(before);
    }

    /** A pattern that does not go on to a side has nothing there. */
    private void stayWithin(String[] pattern) {
        PictureStore.Picture picture = PictureStore.ALL.get(pattern[1], 1);
        boolean isAcross = pattern[2].equals("1");
        boolean isDown = pattern[3].equals("1");
        if (picture != null && !(isAcross && isDown)) {
            Path room = new Path();
            room.addRect(isAcross ? -FAR : 0, isDown ? -FAR : 0, isAcross ? FAR : picture.width, isDown ? FAR : picture.height, Path.Direction.CW);
            room.transform(patternMatrix(pattern));
            canvas.clipPath(room);
        }
    }

    private static Matrix patternMatrix(String[] pattern) {
        Matrix matrix = new Matrix();
        matrix.setValues(new float[] {number(pattern[5]), number(pattern[7]), number(pattern[9]), number(pattern[6]), number(pattern[8]), number(pattern[10]), 0, 0, 1});
        return matrix;
    }

    private static boolean takesAwayAround(String mix) {
        switch (mix) {
            case "source-in":
            case "source-out":
            case "destination-in":
            case "destination-atop":
            case "copy":
                return true;
            default:
                return false;
        }
    }

    private static void setMix(Paint paint, String mix) {
        if (mix.equals("multiply") && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // The older one of this name leaves nothing where nothing was.
            paint.setBlendMode(BlendMode.MULTIPLY);
        } else if (!mix.equals("source-over")) {
            paint.setXfermode(new PorterDuffXfermode(mode(mix)));
        }
    }

    private static PorterDuff.Mode mode(String mix) {
        switch (mix) {
            case "source-in":
                return PorterDuff.Mode.SRC_IN;
            case "source-out":
                return PorterDuff.Mode.SRC_OUT;
            case "source-atop":
                return PorterDuff.Mode.SRC_ATOP;
            case "destination-over":
                return PorterDuff.Mode.DST_OVER;
            case "destination-in":
                return PorterDuff.Mode.DST_IN;
            case "destination-out":
                return PorterDuff.Mode.DST_OUT;
            case "destination-atop":
                return PorterDuff.Mode.DST_ATOP;
            case "lighter":
                return PorterDuff.Mode.ADD;
            case "copy":
                return PorterDuff.Mode.SRC;
            case "xor":
                return PorterDuff.Mode.XOR;
            case "multiply":
                return PorterDuff.Mode.MULTIPLY;
            case "screen":
                return PorterDuff.Mode.SCREEN;
            case "overlay":
                return PorterDuff.Mode.OVERLAY;
            case "darken":
                return PorterDuff.Mode.DARKEN;
            case "lighten":
                return PorterDuff.Mode.LIGHTEN;
            default:
                return PorterDuff.Mode.SRC_OVER;
        }
    }

    /** `#ef476fff`, `linear,0,0,100,0,0,#ff0000ff,1,#0000ffff`, or `pattern,b1,1,0,1,1,0,0,1,0,0`. */
    private static void setStyle(Paint paint, String style, float alpha) {
        if (style.startsWith("#")) {
            int color = color(style);
            paint.setColor(color);
            paint.setAlpha(Math.round(Color.alpha(color) * alpha));
            return;
        }

        String[] parts = style.split(",");
        paint.setAlpha(Math.round(255 * alpha));
        if (parts[0].equals("pattern")) {
            PictureStore.Picture picture = PictureStore.ALL.get(parts[1], 1);
            if (picture == null) {
                paint.setAlpha(0);
                return;
            }
            Shader shader = new BitmapShader(picture.bitmap, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT);
            Matrix place = patternMatrix(parts);
            // Its bitmap may have fewer pixels than the picture.
            place.preScale((float) picture.width / picture.bitmap.getWidth(), (float) picture.height / picture.bitmap.getHeight());
            shader.setLocalMatrix(place);
            paint.setFilterBitmap(parts[4].equals("1"));
            paint.setShader(shader);
            return;
        }

        boolean isLinear = parts[0].equals("linear");
        boolean isConic = parts[0].equals("conic");
        int first = isLinear ? 5 : isConic ? 4 : 7;
        int count = (parts.length - first) / 2;
        // Android wants two colours at least. A gradient without one paints nothing, and one colour is that colour.
        int[] colors = new int[Math.max(count, 2)];
        float[] offsets = new float[colors.length];
        for (int stop = 0; stop < count; stop++) {
            offsets[stop] = number(parts[first + stop * 2]);
            colors[stop] = color(parts[first + stop * 2 + 1]);
        }
        if (count == 1) {
            offsets[1] = 1;
            colors[1] = colors[0];
        }
        if (isConic) {
            // `conic,angle,x,y`: round a point, from that angle on.
            float x = number(parts[2]);
            float y = number(parts[3]);
            Shader shader = new SweepGradient(x, y, colors, offsets);
            Matrix turn = new Matrix();
            turn.setRotate((float) Math.toDegrees(number(parts[1])), x, y);
            shader.setLocalMatrix(turn);
            paint.setShader(shader);
            return;
        }
        paint.setShader(isLinear
            ? new LinearGradient(number(parts[1]), number(parts[2]), number(parts[3]), number(parts[4]), colors, offsets, Shader.TileMode.CLAMP)
            : radial(parts, colors, offsets));
    }

    /** `radial,x0,y0,r0,x1,y1,r1`: from one circle to another. */
    private static Shader radial(String[] parts, int[] colors, float[] offsets) {
        float startRadius = Math.max(0, number(parts[3]));
        float radius = Math.max(SHARP, number(parts[6]));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            long[] wide = new long[colors.length];
            for (int index = 0; index < colors.length; index++) {
                wide[index] = Color.pack(colors[index]);
            }
            return new RadialGradient(
                number(parts[1]), number(parts[2]), startRadius, number(parts[4]), number(parts[5]), radius, wide, offsets, Shader.TileMode.CLAMP);
        }
        // An older Android has only the second circle, so the colours begin where the first one ends.
        float[] moved = new float[offsets.length];
        for (int index = 0; index < offsets.length; index++) {
            moved[index] = (startRadius + (radius - startRadius) * offsets[index]) / radius;
        }
        return new RadialGradient(number(parts[4]), number(parts[5]), radius, colors, moved, Shader.TileMode.CLAMP);
    }

    /** `#color,blur,x,y`. The web's shadow falls as far and is as soft however the canvas is turned, and Android's turns with it. */
    private static void setShadow(Paint paint, String shadow, Matrix matrix) {
        if (shadow.isEmpty()) {
            return;
        }
        String[] parts = shadow.split(",");
        float[] offset = {number(parts[2]), number(parts[3])};
        Matrix back = new Matrix();
        float scale = 1;
        if (matrix.invert(back)) {
            back.mapVectors(offset);
            scale = back.mapRadius(1);
        }
        paint.setShadowLayer(Math.max(SHARP, radiusOf(number(parts[1])) * scale), offset[0], offset[1], color(parts[0]));
    }

    /** The two say in different numbers how soft it is: half the web's blur is the spread, and Skia has it from a radius so. */
    private static float radiusOf(float blur) {
        return Math.max(SHARP, (blur / 2 - 0.5f) / 0.57735f);
    }

    /** `width,cap,join,miter,dashOffset,dash…` for a line, and nothing for what is filled. */
    private static void setPen(Paint paint, String pen) {
        if (pen.isEmpty()) {
            return;
        }
        String[] parts = pen.split(",");
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(number(parts[0]));
        paint.setStrokeCap(parts[1].equals("round") ? Paint.Cap.ROUND : parts[1].equals("square") ? Paint.Cap.SQUARE : Paint.Cap.BUTT);
        paint.setStrokeJoin(parts[2].equals("round") ? Paint.Join.ROUND : parts[2].equals("bevel") ? Paint.Join.BEVEL : Paint.Join.MITER);
        paint.setStrokeMiter(number(parts[3]));
        if (parts.length > 5) {
            float[] dash = new float[parts.length - 5];
            for (int index = 0; index < dash.length; index++) {
                dash[index] = number(parts[index + 5]);
            }
            paint.setPathEffect(new DashPathEffect(dash, number(parts[4])));
        }
    }

    // ---- Reading the parts ---------------------------------------------------------------------

    private static float number(String text) {
        return Float.parseFloat(text);
    }

    /** `#rrggbbaa`, which Android has with the alpha first. */
    private static int color(String text) {
        long value = Long.parseLong(text.substring(1), 16);
        return (int) (value >>> 8) | (int) ((value & 0xFF) << 24);
    }

    private static Path.FillType rule(String rule) {
        return rule.equals("evenodd") ? Path.FillType.EVEN_ODD : Path.FillType.WINDING;
    }

    /** `a b c d e f`, or nothing for one that changes nothing. */
    private static Matrix matrix(String text) {
        Matrix matrix = new Matrix();
        if (!text.isEmpty()) {
            String[] n = text.split(" ");
            matrix.setValues(new float[] {number(n[0]), number(n[2]), number(n[4]), number(n[1]), number(n[3]), number(n[5]), 0, 0, 1});
        }
        return matrix;
    }

    /** `M 0 0 L 10 0 Z`, always with a space between, and with nothing in it but `M`, `L`, `Q`, `C` and `Z`. */
    private static Path path(String text) {
        Path path = new Path();
        if (text.isEmpty()) {
            return path;
        }
        String[] n = text.split(" ");
        int at = 0;
        while (at < n.length) {
            switch (n[at]) {
                case "M":
                    path.moveTo(number(n[at + 1]), number(n[at + 2]));
                    at += 3;
                    break;
                case "L":
                    path.lineTo(number(n[at + 1]), number(n[at + 2]));
                    at += 3;
                    break;
                case "Q":
                    path.quadTo(number(n[at + 1]), number(n[at + 2]), number(n[at + 3]), number(n[at + 4]));
                    at += 5;
                    break;
                case "C":
                    path.cubicTo(number(n[at + 1]), number(n[at + 2]), number(n[at + 3]), number(n[at + 4]), number(n[at + 5]), number(n[at + 6]));
                    at += 7;
                    break;
                default:
                    path.close();
                    at += 1;
            }
        }
        return path;
    }

    // ---- Its pixels ----------------------------------------------------------------------------

    /** Put pixels there as they are, four bytes each: red, green, blue, alpha. Those beside the canvas are left out. */
    private void putPixels(int x, int y, int width, int height, String base64) {
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        int[] colors = new int[width * height];
        for (int index = 0; index < colors.length; index++) {
            int at = index * 4;
            colors[index] = (bytes[at + 3] & 0xFF) << 24 | (bytes[at] & 0xFF) << 16 | (bytes[at + 1] & 0xFF) << 8 | (bytes[at + 2] & 0xFF);
        }
        int left = Math.max(0, x);
        int top = Math.max(0, y);
        int right = Math.min(bitmap.getWidth(), x + width);
        int bottom = Math.min(bitmap.getHeight(), y + height);
        if (left < right && top < bottom) {
            bitmap.setPixels(colors, (top - y) * width + left - x, width, left, top, right - left, bottom - top);
        }
    }

    /** The pixels in this part, as `putPixels` takes them. Those beside the canvas are transparent. */
    String pixels(int x, int y, int width, int height) {
        int[] colors = new int[width * height];
        if (bitmap != null) {
            int left = Math.max(0, x);
            int top = Math.max(0, y);
            int right = Math.min(bitmap.getWidth(), x + width);
            int bottom = Math.min(bitmap.getHeight(), y + height);
            if (left < right && top < bottom) {
                bitmap.getPixels(colors, (top - y) * width + left - x, width, left, top, right - left, bottom - top);
            }
        }
        byte[] bytes = new byte[colors.length * 4];
        for (int index = 0; index < colors.length; index++) {
            int at = index * 4;
            bytes[at] = (byte) (colors[index] >> 16);
            bytes[at + 1] = (byte) (colors[index] >> 8);
            bytes[at + 2] = (byte) colors[index];
            bytes[at + 3] = (byte) (colors[index] >>> 24);
        }
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    /** All of it as a `data:` address. A type that Android cannot write becomes a PNG, as in a browser. */
    String address(String type, double quality) {
        return address(bitmap, type, quality);
    }

    static String address(Bitmap bitmap, String type, double quality) {
        if (bitmap == null) {
            return "data:,";
        }
        boolean isJpeg = type.equals("image/jpeg");
        boolean isWebp = type.equals("image/webp");
        Bitmap shown = bitmap;
        if (isJpeg) {
            // It has nothing transparent, and what was is black on the web.
            shown = Bitmap.createBitmap(bitmap.getWidth(), bitmap.getHeight(), Bitmap.Config.ARGB_8888);
            shown.eraseColor(Color.BLACK);
            new Canvas(shown).drawBitmap(bitmap, 0, 0, null);
        }
        boolean isGiven = quality >= 0 && quality <= 1;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        shown.compress(
            isJpeg ? Bitmap.CompressFormat.JPEG : isWebp ? Bitmap.CompressFormat.WEBP : Bitmap.CompressFormat.PNG,
            (int) Math.round((isGiven ? quality : 0.92) * 100),
            bytes);
        String written = isJpeg || isWebp ? type : "image/png";
        return "data:" + written + ";base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }
}

package dev.auwla.host;

import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.os.Build;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.text.TypefaceCache;

import java.util.Locale;

/** Words that are drawn without an element of Lynx's: those on a `<canvas>`, and those in an `<svg>`. */
final class Letters {

    /** The size that outlines are asked for in, whatever they are for. The larger it is, the finer they are. */
    private static final float LARGE = 1000;

    private Letters() {}

    /** What letters of this font are drawn and measured with. The families are asked for as they are for any text of the page. */
    static Paint pen(LynxContext context, float size, int weight, boolean isItalic, String families) {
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

    /**
     * Some words as one path for an `<svg>` (`elements/svg/phone-words.ts`), from 0, 0 on, on the line that they stand on. There
     * is no `path` in the answer if one of them is a picture, as an emoji is.
     */
    static JavaOnlyMap outlines(LynxContext context, ReadableMap question) {
        String text = question.getString("text");
        double scale = question.getDouble("size") / LARGE;
        Paint pen = pen(context, LARGE, question.getInt("weight"), question.getBoolean("italic"), question.getString("families"));

        Paint.FontMetrics metrics = pen.getFontMetrics();
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putDouble("width", pen.measureText(text) * scale);
        answer.putDouble("ascent", -metrics.ascent * scale);
        answer.putDouble("descent", metrics.descent * scale);
        if (!hasPictures(text, pen)) {
            Path path = new Path();
            pen.getTextPath(text, 0, text.length(), 0, 0, path);
            answer.putString("path", written(path, scale));
        }
        return answer;
    }

    /** Whether something in `text` takes room and has no outline. */
    private static boolean hasPictures(String text, Paint pen) {
        for (int at = 0; at < text.length(); at += Character.charCount(text.codePointAt(at))) {
            int letter = text.codePointAt(at);
            int end = at + Character.charCount(letter);
            if (letter > '~' && !Character.isWhitespace(letter) && !Character.isSpaceChar(letter)) {
                Path path = new Path();
                pen.getTextPath(text, at, end, 0, 0, path);
                if (path.isEmpty() && pen.measureText(text, at, end) > 0) {
                    return true;
                }
            }
        }
        return false;
    }

    /** `M 0 0 L 10 0 Z`. Android gives a path as straight lines, here so short that nobody sees it. */
    private static String written(Path path, double scale) {
        // Three numbers for each point: how far along the path it is, and where.
        float[] points = path.approximate(1);
        StringBuilder text = new StringBuilder();
        for (int at = 0; at + 2 < points.length; at += 3) {
            // Two points that are as far along are the end of one line and the beginning of another.
            boolean begins = at == 0 || points[at] == points[at - 3];
            if (begins && at > 0) {
                text.append("Z ");
            }
            text.append(begins ? "M " : "L ").append(number(points[at + 1] * scale)).append(' ').append(number(points[at + 2] * scale)).append(' ');
        }
        return text.length() == 0 ? "" : text.append('Z').toString();
    }

    private static String number(double value) {
        String text = String.format(Locale.ROOT, "%.3f", value);
        int end = text.length();
        while (text.charAt(end - 1) == '0') {
            end--;
        }
        return text.substring(0, text.charAt(end - 1) == '.' ? end - 1 : end);
    }
}

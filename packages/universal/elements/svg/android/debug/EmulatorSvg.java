package dev.auwla.host;

import android.content.Context;
import android.graphics.Canvas;
import android.os.Build;
import android.util.Log;
import android.view.View;

import com.caverock.androidsvg.RenderOptions;
import com.caverock.androidsvg.SVG;
import com.caverock.androidsvg.SVGParseException;
import com.lynx.react.bridge.Callback;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.react.bridge.mapbuffer.MapBuffer;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.LynxUIMethod;
import com.lynx.tasm.behavior.PropertyIDConstants;
import com.lynx.tasm.behavior.StylesDiffMap;
import com.lynx.tasm.behavior.ui.LynxUI;

import java.util.Locale;

/**
 * `<svg>` on the emulator of a PC, in debug builds.
 *
 * Lynx draws an `<svg>` with a native library, `libserval_svg.so`, which it has for the processors of phones
 * and not for a PC's (`x86_64`). There every icon stayed empty. So on such a processor the same drawing is made
 * with AndroidSVG, which is Java alone. A phone always has Lynx's own.
 *
 * The class is public because Lynx calls its method by the name.
 */
public final class EmulatorSvg extends LynxUI<EmulatorSvg.Drawing> {

    private EmulatorSvg(LynxContext context) {
        super(context);
        setLynxMask(Mask.over(this, mDrawableCallback));
    }

    /** Whether this is a processor Lynx has no library for. */
    static boolean isNeeded() {
        return Build.SUPPORTED_ABIS[0].equals("x86_64");
    }

    static LynxUI create(LynxContext context) {
        return new EmulatorSvg(context);
    }

    @Override
    protected Drawing createView(Context context) {
        return new Drawing(context);
    }

    /** As the phone's own answers it (`SvgBehavior`). Lynx calls it by its name. */
    @LynxUIMethod
    public void auwlaWords(ReadableMap question, Callback answer) {
        answer.invoke(0, Letters.outlines(getLynxContext(), question));
    }

    /** Take the two things a drawing is made of: its text, and the CSS `color` that `currentColor` means. */
    @Override
    public void updatePropertiesInterval(StylesDiffMap changes) {
        super.updatePropertiesInterval(changes);
        if (changes == null) {
            return;
        }

        if (changes.hasKey("content")) {
            mView.setContent(changes.getString("content"));
        }

        MapBuffer styles = changes.getStyleMap();
        if (styles != null && styles.contains(PropertyIDConstants.Color)) {
            MapBuffer.DataType type = styles.getType(PropertyIDConstants.Color);
            if (type == MapBuffer.DataType.INT) {
                mView.setColor(styles.getInt(PropertyIDConstants.Color));
            } else if (type == MapBuffer.DataType.LONG) {
                mView.setColor((int) styles.getLong(PropertyIDConstants.Color));
            }
        }
    }

    /** The view with the drawing, as big as the element. */
    static final class Drawing extends View {

        private static final int BLACK = 0xFF000000;

        private String content = "";
        private int color = BLACK;
        /** The drawing as it was read last, or null when it has to be read anew. */
        private SVG drawing;

        Drawing(Context context) {
            super(context);
        }

        void setContent(String text) {
            content = text == null ? "" : text;
            readAgain();
        }

        void setColor(int next) {
            color = next;
            readAgain();
        }

        private void readAgain() {
            drawing = null;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (content.isEmpty() || getWidth() == 0 || getHeight() == 0) {
                return;
            }

            if (drawing == null) {
                try {
                    String opaque = String.format(Locale.ROOT, "#%06x", color & 0xFFFFFF);
                    drawing = SVG.getFromString(content.replace("currentColor", opaque));
                } catch (SVGParseException error) {
                    Log.e("Auwla", "An <svg> could not be read: " + content, error);
                    content = "";
                    return;
                }
            }
            // A pixel of the drawing is one of the page, which is several of the screen's.
            float density = getResources().getDisplayMetrics().density;
            canvas.save();
            canvas.scale(density, density);
            drawing.renderToCanvas(canvas, new RenderOptions().viewPort(0, 0, getWidth() / density, getHeight() / density));
            canvas.restore();
        }
    }
}

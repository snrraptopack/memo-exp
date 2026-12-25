package dev.auwla.host;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.view.View;

import com.lynx.react.bridge.Callback;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.LynxUIMethod;
import com.lynx.tasm.behavior.StylesDiffMap;
import com.lynx.tasm.behavior.ui.LynxUI;

/**
 * The view of a `<canvas>`. The page sends what was painted since the last time, as lines of text (`canvas.ts`), and they
 * are drawn into a picture that this keeps. That picture is shown in the element's box, however large the CSS makes it.
 *
 * The class and its methods are public because Lynx calls them by their names.
 */
public final class CanvasUI extends LynxUI<CanvasUI.Board> {

    /** What a method answers with when it went well. */
    private static final int DONE = 0;

    private final CanvasPicture picture;

    CanvasUI(LynxContext context) {
        super(context);
        picture = new CanvasPicture(context);
    }

    @Override
    protected Board createView(Context context) {
        return new Board(context);
    }

    @Override
    public void updatePropertiesInterval(StylesDiffMap changes) {
        super.updatePropertiesInterval(changes);
        if (changes != null && changes.hasKey("draw")) {
            String told = changes.getString("draw");
            if (told != null) {
                // Its first line is only a count, so that the same paints twice are not taken for no change.
                draw(told.substring(told.indexOf('\n') + 1));
            }
        }
    }

    private void draw(String lines) {
        if (!lines.isEmpty()) {
            picture.draw(lines);
            mView.invalidate();
        }
    }

    // ---- What the page asks, which is answered before the page goes on -------------------------

    /** The pixels in a part of it: `getImageData()`. */
    @LynxUIMethod
    public void auwlaPixels(ReadableMap asked, Callback callback) {
        draw(asked.getString("draw"));
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putString("pixels", picture.pixels(asked.getInt("x"), asked.getInt("y"), asked.getInt("width"), asked.getInt("height")));
        callback.invoke(DONE, answer);
    }

    /** How large some words are: `measureText()`. */
    @LynxUIMethod
    public void auwlaMeasure(ReadableMap asked, Callback callback) {
        draw(asked.getString("draw"));
        Paint pen = picture.letters((float) asked.getDouble("size"), asked.getInt("weight"), asked.getBoolean("italic"), asked.getString("families"));
        Paint.FontMetrics metrics = pen.getFontMetrics();
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putDouble("width", pen.measureText(asked.getString("text")));
        answer.putDouble("ascent", -metrics.ascent);
        answer.putDouble("descent", metrics.descent);
        callback.invoke(DONE, answer);
    }

    /** All of it as a file: `toDataURL()`. */
    @LynxUIMethod
    public void auwlaPicture(ReadableMap asked, Callback callback) {
        draw(asked.getString("draw"));
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putString("address", picture.address(asked.getString("type"), asked.getDouble("quality")));
        callback.invoke(DONE, answer);
    }

    /** Shows the picture in the element's box, within its border and its padding. */
    final class Board extends View {

        private final Paint smooth = new Paint(Paint.FILTER_BITMAP_FLAG);
        private final Paint inSquares = new Paint();
        private final Rect box = new Rect();

        Board(Context context) {
            super(context);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            Bitmap bitmap = picture.bitmap();
            if (bitmap == null) {
                return;
            }
            box.set(
                getBorderLeftWidth() + CanvasUI.this.getPaddingLeft(),
                getBorderTopWidth() + CanvasUI.this.getPaddingTop(),
                getWidth() - getBorderRightWidth() - CanvasUI.this.getPaddingRight(),
                getHeight() - getBorderBottomWidth() - CanvasUI.this.getPaddingBottom()
            );
            // `image-rendering: pixelated` and `crisp-edges`: the squares of a small picture made large stay squares.
            canvas.drawBitmap(bitmap, null, box, getImageRendering() == 0 ? smooth : inSquares);
        }
    }
}

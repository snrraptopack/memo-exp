package dev.auwla.host;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.view.View;

import com.lynx.react.bridge.Callback;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.LynxUIMethod;
import com.lynx.tasm.behavior.StylesDiffMap;
import com.lynx.tasm.behavior.ui.LynxUI;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * The view of a `<canvas>`, which shows the picture whose name is its `board`, in the element's box, however large the CSS
 * makes that.
 *
 * One of them on each page is the workshop, which nobody sees. The page has it draw what was painted on any canvas, as lines
 * of text, and asks it for what is there (`elements/canvas/android-board.ts`): Lynx calls the methods of an element only while
 * that is on the page, and a canvas need not be.
 *
 * The class and its methods are public because Lynx calls them by their names.
 */
public final class CanvasUI extends LynxUI<CanvasUI.Board> {

    /** What a method answers with when it went well. */
    private static final int DONE = 0;

    /** The pictures of all canvases, by the names that the page gives them. */
    private static final Map<String, CanvasPicture> PICTURES = new HashMap<>();

    /** The names this was asked about, as the workshop. They go with it. */
    private final Set<String> asked = new HashSet<>();

    /** What this shows. Null for the workshop. */
    private CanvasPicture shown;

    CanvasUI(LynxContext context) {
        super(context);
        setLynxMask(Mask.over(this, mDrawableCallback));
    }

    @Override
    protected Board createView(Context context) {
        return new Board(context);
    }

    @Override
    public void updatePropertiesInterval(StylesDiffMap changes) {
        super.updatePropertiesInterval(changes);
        if (changes != null && changes.hasKey("board") && changes.getString("board") != null) {
            shown = pictureOf(changes.getString("board"));
            shown.showIn(mView);
        }
    }

    @Override
    public void destroy() {
        PICTURES.keySet().removeAll(asked);
        asked.clear();
        super.destroy();
    }

    private CanvasPicture pictureOf(String name) {
        return named(name, getLynxContext());
    }

    /** The picture of the canvas with this name, also for what draws on it in another way: WebGL. */
    static CanvasPicture named(String name, LynxContext context) {
        CanvasPicture picture = PICTURES.get(name);
        if (picture == null) {
            picture = new CanvasPicture(context);
            PICTURES.put(name, picture);
        }
        return picture;
    }

    /** The page with these canvases is gone. */
    static void forget(Set<String> names) {
        PICTURES.keySet().removeAll(names);
    }

    // ---- What the page asks the workshop, which is answered before the page goes on ------------

    /** The picture that is asked about, with all that was painted on it until now. */
    private CanvasPicture painted(ReadableMap question) {
        String name = question.getString("canvas");
        CanvasPicture picture = pictureOf(name);
        asked.add(name);
        String lines = question.getString("draw");
        if (!lines.isEmpty()) {
            picture.draw(lines);
        }
        return picture;
    }

    @LynxUIMethod
    public void auwlaDraw(ReadableMap question, Callback callback) {
        painted(question);
        callback.invoke(DONE);
    }

    /** The pixels in a part of it: `getImageData()`. */
    @LynxUIMethod
    public void auwlaPixels(ReadableMap question, Callback callback) {
        CanvasPicture picture = painted(question);
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putString("pixels", picture.pixels(question.getInt("x"), question.getInt("y"), question.getInt("width"), question.getInt("height")));
        callback.invoke(DONE, answer);
    }

    /** All of it as a file: `toDataURL()`. */
    @LynxUIMethod
    public void auwlaPicture(ReadableMap question, Callback callback) {
        CanvasPicture picture = painted(question);
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putString("address", picture.address(question.getString("type"), question.getDouble("quality")));
        callback.invoke(DONE, answer);
    }

    /** Keep what is on it now, as a picture for any canvas to draw. */
    @LynxUIMethod
    public void auwlaKeep(ReadableMap question, Callback callback) {
        Bitmap bitmap = painted(question).bitmap();
        if (bitmap != null) {
            PictureStore.ALL.keep(question.getString("id"), bitmap.copy(Bitmap.Config.ARGB_8888, false));
        }
        callback.invoke(DONE);
    }

    /** The page has no use for these any more: canvases, and pictures that were kept. */
    @LynxUIMethod
    public void auwlaForget(ReadableMap question, Callback callback) {
        ReadableArray names = question.getArray("names");
        for (int index = 0; index < names.size(); index++) {
            String name = names.getString(index);
            PICTURES.remove(name);
            asked.remove(name);
            PictureStore.ALL.drop(name);
        }
        callback.invoke(DONE);
    }

    /** How large some words are: `measureText()`. */
    @LynxUIMethod
    public void auwlaMeasure(ReadableMap question, Callback callback) {
        Paint pen = CanvasPicture.letters(
            getLynxContext(), (float) question.getDouble("size"), question.getInt("weight"), question.getBoolean("italic"), question.getString("families"));
        Paint.FontMetrics metrics = pen.getFontMetrics();
        JavaOnlyMap answer = new JavaOnlyMap();
        answer.putDouble("width", pen.measureText(question.getString("text")));
        answer.putDouble("ascent", -metrics.ascent);
        answer.putDouble("descent", metrics.descent);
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
            Bitmap bitmap = shown == null ? null : shown.bitmap();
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

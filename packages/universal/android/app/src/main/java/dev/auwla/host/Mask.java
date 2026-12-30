package dev.auwla.host;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.view.View;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.StyleConstants;
import com.lynx.tasm.behavior.ui.LynxBaseUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.background.LayerManager;
import com.lynx.tasm.behavior.ui.background.MaskLayerManager;
import com.lynx.tasm.behavior.ui.utils.LynxMask;
import com.lynx.tasm.behavior.ui.utils.MaskDrawable;
import com.lynx.tasm.behavior.ui.utils.Spacing;

import java.util.ArrayList;
import java.util.List;

/**
 * The mask of an element: `mask-image` and the styles beside it. Every element of ours that can have one gives this to
 * Lynx as it is made (`setLynxMask`), which then has all of those styles come here. Lynx's own falls short of a browser:
 *
 * - Only its plain `view` draws it. Over words, a picture or a box that scrolls, this is drawn over what is there.
 * - `mask-image: none` was a mask with nothing in it, which left nothing of the element. Here it is none.
 * - It has no `mask-composite`. The build puts that behind the boxes of `mask-clip` (`src/shared/mask-joins.ts`).
 * - Without a `mask-position` it put a small picture in the middle.
 *
 * An element with a mask is drawn into a layer of its own, of which the mask then leaves a part. A layer takes memory by
 * the size of the element, so none is made without a mask.
 */
final class Mask extends LynxMask {

    /** `mask-clip` has this many boxes, and what stands behind them is how the pictures are joined. */
    private static final int BOXES = 8;

    private final LynxUI<?> ui;
    private final boolean isLynxDrawing;

    private Mask(LynxUI<?> ui, boolean isLynxDrawing, Drawable.Callback callback) {
        super(ui.getLynxContext());
        this.ui = ui;
        this.isLynxDrawing = isLynxDrawing;
        setDrawableCallback(callback);
    }

    /** For an element that Lynx draws the mask of: a `UIView`, or one that extends it. */
    static Mask inView(LynxUI<?> ui, Drawable.Callback callback) {
        return new Mask(ui, true, callback);
    }

    /** For any other: it lies over all that the element's Android view draws, its children too. Over the first kind, a fade would be there twice. */
    static Mask over(LynxUI<?> ui, Drawable.Callback callback) {
        return new Mask(ui, false, callback);
    }

    // Lynx tells each element's mask of its borders and more. Most have none, and learn it once they get one.

    @Override
    protected MaskDrawable getOrCreateViewLayer() {
        if (mLayerDrawable != null) {
            return mLayerDrawable;
        }
        MaskDrawable made = super.getOrCreateViewLayer();
        made.setBorderWidth(Spacing.LEFT, ui.getBorderLeftWidth());
        made.setBorderWidth(Spacing.TOP, ui.getBorderTopWidth());
        made.setBorderWidth(Spacing.RIGHT, ui.getBorderRightWidth());
        made.setBorderWidth(Spacing.BOTTOM, ui.getBorderBottomWidth());
        made.setPaddingWidth(ui.getPaddingTop(), ui.getPaddingRight(), ui.getPaddingBottom(), ui.getPaddingLeft());
        if (!isLynxDrawing && ui.getView() != null) {
            ui.getView().getOverlay().add(new Over(ui.getView(), made));
        }
        return made;
    }

    @Override
    public void setBorderWidth(int side, float width) {
        if (mLayerDrawable != null) {
            super.setBorderWidth(side, width);
        }
    }

    @Override
    public void setBitmapConfig(Bitmap.Config config) {
        if (mLayerDrawable != null) {
            super.setBitmapConfig(config);
        }
    }

    @Override
    public void setEnableBitmapGradient(boolean enable) {
        if (mLayerDrawable != null) {
            super.setEnableBitmapGradient(enable);
        }
    }

    @Override
    protected MaskDrawable createLayerDrawable() {
        return new MaskDrawable(mContext, mFontSize) {
            @Override
            protected MaskLayerManager createLayerManager() {
                return new Pictures(mContext, this, mCurFontSize, ui);
            }
        };
    }

    /** The pictures of a mask, each with its own part of the other styles, so that each can be joined with those below it. */
    private static final class Pictures extends MaskLayerManager {

        private final LynxUI<?> ui;
        /** The topmost first, as the style has them. */
        private final List<Picture> all = new ArrayList<>();
        private final Paint paint = new Paint();
        private ReadableArray sizes;
        private ReadableArray places;
        private ReadableArray repeats;
        private ReadableArray origins;
        private ReadableArray clips;

        Pictures(LynxContext context, Drawable drawable, float fontSize, LynxUI<?> ui) {
            super(context, drawable, fontSize);
            this.ui = ui;
        }

        @Override
        public void setLayerImage(ReadableArray images, LynxBaseUI of) {
            for (Picture picture : all) {
                picture.onDetach();
            }
            all.clear();
            boolean isAny = false;
            for (int at = 0; images != null && at < images.size(); at++) {
                boolean isNone = images.getInt(at) == StyleConstants.BACKGROUND_IMAGE_NONE;
                Picture picture = new Picture(mContext, mDrawable, mCurFontSize);
                picture.setBitmapConfig(mBitmapConfig);
                // What sort it is, and behind that what is in it.
                picture.setLayerImage(new Part(images, at, isNone ? 1 : 2), of);
                all.add(picture);
                isAny |= !isNone;
                at += isNone ? 0 : 1;
            }
            if (!isAny) {
                all.clear();
            }
            deal();
            needLayer();
        }

        @Override
        public void setLayerSize(ReadableArray given) {
            sizes = given;
            deal();
        }

        @Override
        public void setLayerPosition(ReadableArray given) {
            places = given;
            deal();
        }

        @Override
        public void setLayerRepeat(ReadableArray given) {
            repeats = given;
            deal();
        }

        @Override
        public void setLayerOrigin(ReadableArray given) {
            origins = given;
            deal();
        }

        @Override
        public void setLayerClip(ReadableArray given) {
            clips = given;
            deal();
        }

        /** Give each picture its part of each list. */
        private void deal() {
            ReadableArray boxes = clips != null && clips.size() > BOXES ? new Part(clips, 0, BOXES) : clips;
            for (int index = 0; index < all.size(); index++) {
                Picture picture = all.get(index);
                // A length and its unit, across and down.
                picture.setLayerSize(partOf(sizes, index, 4));
                ReadableArray place = partOf(places, index, 4);
                picture.setLayerPosition(place == null ? JavaOnlyArray.of(0, 0, 0, 0) : place);
                picture.setLayerRepeat(partOf(repeats, index, 2));
                picture.setLayerOrigin(partOf(origins, index, 1));
                picture.setLayerClip(partOf(boxes, index, 1));
            }
            ui.invalidate();
        }

        /** With fewer of them than pictures, they begin again. */
        private static ReadableArray partOf(ReadableArray list, int index, int length) {
            int count = list == null ? 0 : list.size() / length;
            return count == 0 ? null : new Part(list, (index % count) * length, length);
        }

        /** The view's own layer, which the mask leaves a part of. Taking a `filter` away takes the layer too. */
        private void needLayer() {
            View view = ui.getView();
            if (!all.isEmpty() && view != null && view.getLayerType() != View.LAYER_TYPE_HARDWARE) {
                view.setWillNotDraw(false);
                view.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            }
        }

        @Override
        public boolean hasImageLayers() {
            return !all.isEmpty();
        }

        @Override
        public void draw(Canvas canvas, RectF border, RectF padding, RectF content, RectF clip, Path outer, Path inner, boolean hasBorder) {
            int mask = layerFor(canvas, PorterDuff.Mode.DST_IN);
            int lowest = all.size() - 1;
            for (int index = lowest; index >= 0; index--) {
                PorterDuff.Mode join = index == lowest ? null : joinOf(index);
                int saved = join == null ? canvas.save() : layerFor(canvas, join);
                all.get(index).draw(canvas, border, padding, content, clip, outer, inner, hasBorder);
                canvas.restoreToCount(saved);
            }
            canvas.restoreToCount(mask);
        }

        /** What is drawn next goes together, in this way, with what is there. */
        private int layerFor(Canvas canvas, PorterDuff.Mode mode) {
            paint.setXfermode(new PorterDuffXfermode(mode));
            return canvas.saveLayer(null, paint);
        }

        /** How a picture goes with those below it. Null for `add`. The boxes that say so are in `src/shared/mask-joins.ts`. */
        private PorterDuff.Mode joinOf(int index) {
            int count = clips == null ? 0 : (clips.size() - BOXES) / 2;
            if (count <= 0) {
                return null;
            }
            int at = BOXES + (index % count) * 2;
            if (clips.getInt(at) == StyleConstants.BACKGROUND_CLIP_CONTENT_BOX) {
                return PorterDuff.Mode.XOR;
            }
            switch (clips.getInt(at + 1)) {
                case StyleConstants.BACKGROUND_CLIP_PADDING_BOX:
                    return PorterDuff.Mode.SRC_OUT;
                case StyleConstants.BACKGROUND_CLIP_CONTENT_BOX:
                    return PorterDuff.Mode.SRC_IN;
                default:
                    return null;
            }
        }

        // What Lynx asks of the pictures it has.

        @Override
        public void setBitmapConfig(Bitmap.Config config) {
            super.setBitmapConfig(config);
            for (Picture picture : all) {
                picture.setBitmapConfig(config);
            }
        }

        @Override
        public void setEnableBitmapGradient(boolean enable) {
            super.setEnableBitmapGradient(enable);
            for (Picture picture : all) {
                picture.setEnableBitmapGradient(enable);
            }
        }

        @Override
        public void configureBounds(Rect bounds) {
            for (Picture picture : all) {
                picture.configureBounds(bounds);
            }
        }

        @Override
        public void onAttach() {
            for (Picture picture : all) {
                picture.onAttach();
            }
        }

        @Override
        public void onDetach() {
            for (Picture picture : all) {
                picture.onDetach();
            }
        }

        @Override
        public void onLynxUIPropsUpdated() {
            needLayer();
            for (Picture picture : all) {
                picture.onLynxUIPropsUpdated();
            }
        }
    }

    /** One picture, as Lynx draws a mask of one. */
    private static final class Picture extends LayerManager {

        Picture(LynxContext context, Drawable drawable, float fontSize) {
            super(context, drawable, fontSize);
        }

        @Override
        protected boolean isMask() {
            return true;
        }
    }

    /** A mask over what an Android view draws. It stays where the box is while what is in the box scrolls. */
    private static final class Over extends Drawable {

        private final View view;
        private final MaskDrawable mask;

        Over(View view, MaskDrawable mask) {
            this.view = view;
            this.mask = mask;
        }

        @Override
        public void draw(Canvas canvas) {
            canvas.save();
            canvas.translate(view.getScrollX(), view.getScrollY());
            mask.setBounds(0, 0, view.getWidth(), view.getHeight());
            mask.draw(canvas);
            canvas.restore();
        }

        // A drawable has to have these. Nothing sets them here.

        @Override
        public void setAlpha(int alpha) {}

        @Override
        public void setColorFilter(ColorFilter filter) {}

        @Override
        public int getOpacity() {
            return PixelFormat.TRANSLUCENT;
        }
    }
}

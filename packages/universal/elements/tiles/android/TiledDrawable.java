package dev.auwla.host;

import android.graphics.Canvas;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;

import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.background.BackgroundGradientLayer;
import com.lynx.tasm.behavior.ui.background.BackgroundLayerDrawable;
import com.lynx.tasm.behavior.ui.background.BackgroundLayerManager;
import com.lynx.tasm.behavior.ui.background.BackgroundRepeat;
import com.lynx.tasm.behavior.ui.background.BackgroundSize;
import com.lynx.tasm.behavior.ui.utils.BackgroundDrawable;
import com.lynx.tasm.utils.PixelUtils;

import java.util.List;

/**
 * Lynx's drawing of a background, with each tile of it where it belongs.
 *
 * A tile of 17.66 pixels is 18 wide for Lynx, and the next one begins 18 further on. Here the tile that begins at
 * 31 × 17.66 begins at the pixel nearest to that, and ends where the next one begins. So the tiles are 17 or 18 pixels
 * wide, their edges stay sharp, and the last one ends where the box does.
 */
final class TiledDrawable extends BackgroundDrawable {

    TiledDrawable(LynxContext context, float fontSize) {
        super(context, fontSize);
    }

    @Override
    protected BackgroundLayerManager createLayerManager() {
        return new TiledLayers(mContext, this, mCurFontSize);
    }

    private static final class TiledLayers extends BackgroundLayerManager {

        /** The numbers Lynx gives the boxes that a background begins in, and is cut off at. */
        private static final int PADDING_BOX = 0;
        private static final int BORDER_BOX = 1;
        private static final int CONTENT_BOX = 2;
        private static final int BORDER_AREA = 4;

        TiledLayers(LynxContext context, Drawable drawable, float fontSize) {
            super(context, drawable, fontSize);
        }

        @Override
        public void draw(
            Canvas canvas, RectF borderBox, RectF paddingBox, RectF contentBox, RectF clipBox, Path outer, Path inner, boolean hasBorder
        ) {
            if (!hasUnevenTiles(borderBox, paddingBox, contentBox)) {
                super.draw(canvas, borderBox, paddingBox, contentBox, clipBox, outer, inner, hasBorder);
                return;
            }
            // The first layer lies on top.
            for (int layer = mImageLayerDrawableList.size() - 1; layer >= 0; layer--) {
                if (mImageLayerDrawableList.get(layer).isReady()) {
                    drawLayer(canvas, layer, borderBox, paddingBox, contentBox, outer, inner);
                }
            }
        }

        /** Whether some layer has tiles that are no whole number of pixels, and none is of a kind left to Lynx. */
        private boolean hasUnevenTiles(RectF borderBox, RectF paddingBox, RectF contentBox) {
            boolean found = false;
            for (int layer = 0; layer < mImageLayerDrawableList.size(); layer++) {
                float[] tile = sizeOf(layer, boxOf(of(mImageOriginList, layer, PADDING_BOX), borderBox, paddingBox, contentBox));
                if (tile == null || of(mImageClipList, layer, BORDER_BOX) == BORDER_AREA) {
                    return false;
                }
                boolean uneven = tile[0] != Math.round(tile[0]) || tile[1] != Math.round(tile[1]);
                found |= uneven && (repeatOf(layer, 0) != BackgroundRepeat.NO_REPEAT || repeatOf(layer, 1) != BackgroundRepeat.NO_REPEAT);
            }
            return found;
        }

        private void drawLayer(
            Canvas canvas, int layer, RectF borderBox, RectF paddingBox, RectF contentBox, Path outer, Path inner
        ) {
            BackgroundLayerDrawable image = mImageLayerDrawableList.get(layer);
            RectF box = boxOf(of(mImageOriginList, layer, PADDING_BOX), borderBox, paddingBox, contentBox);
            float[] tile = sizeOf(layer, box);
            if (!(tile[0] >= 1 && tile[1] >= 1)) {
                return;
            }
            int clip = of(mImageClipList, layer, BORDER_BOX);
            RectF within = boxOf(clip, borderBox, paddingBox, contentBox);
            Path rounded = clip == PADDING_BOX || clip == CONTENT_BOX ? inner : outer;

            image.onAttach();
            image.setEnableBitmapGradient(mEnableBitmapGradient);
            image.setPathEffect(null);
            int width = (int) Math.ceil(tile[0]);
            int height = (int) Math.ceil(tile[1]);
            // With a `Rect`: that is the call a gradient works its colors out in.
            image.setBounds(new Rect(0, 0, width, height));

            int before = canvas.save();
            canvas.clipRect(within);
            if (rounded != null) {
                canvas.clipPath(rounded);
            }
            Row across = new Row(box.left + placeOf(layer, 0, box.width() - tile[0]), tile[0], repeatOf(layer, 0), within.left, within.right);
            Row down = new Row(box.top + placeOf(layer, 1, box.height() - tile[1]), tile[1], repeatOf(layer, 1), within.top, within.bottom);
            for (int column = across.first; column <= across.last; column++) {
                for (int row = down.first; row <= down.last; row++) {
                    int left = across.edge(column);
                    int top = down.edge(row);
                    int right = across.edge(column + 1);
                    int bottom = down.edge(row + 1);
                    canvas.save();
                    // The image is as large as the largest tile, and would reach into the next one.
                    if (right - left < width || bottom - top < height) {
                        canvas.clipRect(left, top, right, bottom);
                    }
                    canvas.translate(left, top);
                    image.draw(canvas);
                    canvas.restore();
                }
            }
            canvas.restoreToCount(before);
        }

        /** How large a tile of this layer is, across and down. Null for a size that is not simply said, which Lynx works out. */
        private float[] sizeOf(int layer, RectF box) {
            int count = mImageSizeList.size();
            if (count < 2) {
                return null;
            }
            // A layer without a size of its own has the last one's.
            int at = Math.min(layer * 2, count - 2);
            BackgroundSize across = mImageSizeList.get(at);
            BackgroundSize down = mImageSizeList.get(at + 1);
            if (across.isCover() || across.isContain()) {
                return null;
            }

            BackgroundLayerDrawable image = mImageLayerDrawableList.get(layer);
            boolean isGradient = image instanceof BackgroundGradientLayer;
            // A gradient has no size of its own, and is as large as the box.
            float ownWidth = isGradient ? box.width() : image.getImageWidth() * PixelUtils.dipToPx(1);
            float ownHeight = isGradient ? box.height() : image.getImageHeight() * PixelUtils.dipToPx(1);
            float width = across.apply(box.width(), ownWidth);
            float height = down.apply(box.height(), ownHeight);
            if (across.isAuto()) {
                width = isGradient ? box.width() : height * ownWidth / ownHeight;
            }
            if (down.isAuto()) {
                height = isGradient ? box.height() : width * ownHeight / ownWidth;
            }
            return new float[] {width, height};
        }

        /** How far into the box a tile begins, of the room there is beside it. */
        private float placeOf(int layer, int axis, float room) {
            int count = mImagePosList.size() / 2;
            return count == 0 ? 0 : mImagePosList.get(layer % count * 2 + axis).apply(room);
        }

        private BackgroundRepeat repeatOf(int layer, int axis) {
            int count = mImageRepeatList.size() / 2;
            return count == 0 ? BackgroundRepeat.REPEAT : mImageRepeatList.get(layer % count * 2 + axis);
        }

        /** What a list says of a layer: it begins again where it has fewer than there are layers. */
        private static int of(List<Integer> said, int layer, int otherwise) {
            return said.isEmpty() ? otherwise : said.get(layer % said.size());
        }

        private static RectF boxOf(int name, RectF borderBox, RectF paddingBox, RectF contentBox) {
            if (name == CONTENT_BOX) {
                return contentBox;
            }
            return name == PADDING_BOX ? paddingBox : borderBox;
        }
    }

    /** The tiles along one side of a box: which of them show, and where each begins. */
    private static final class Row {

        final int first;
        final int last;
        private final float start;
        private final float size;

        /** `start` is where one tile begins, and `from` and `to` are the edges of what shows. */
        Row(float start, float size, BackgroundRepeat repeat, float from, float to) {
            this.start = start;
            this.size = size;
            boolean once = repeat == BackgroundRepeat.NO_REPEAT;
            first = once ? 0 : (int) Math.floor((from - start) / size);
            // Not one that would begin less than half a pixel before the edge, and so on it.
            last = once ? 0 : (int) Math.ceil((to - 0.5f - start) / size) - 1;
        }

        int edge(int tile) {
            return Math.round(start + tile * size);
        }
    }
}

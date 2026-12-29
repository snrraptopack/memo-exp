package dev.auwla.host;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.RectF;
import android.view.View;

import com.lynx.tasm.behavior.ui.LynxBaseUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.UIShadowProxy;
import com.lynx.tasm.behavior.ui.view.AndroidView;

/**
 * The Android view of a box, which fades as in a browser: with all that it holds, also what sticks out of it.
 *
 * To fade a view, Android draws it into a layer first, and that is as large as the view. The shadow of a card in a box
 * with an `opacity` was cut off at the box, and so was a child that a margin or a `transform` puts further out. It came
 * back at once as the box had faded in. So this view tells Android that it does so itself (`onSetAlpha`), and takes a
 * layer for all there is.
 */
final class BoxView extends AndroidView {

    private static final int OPAQUE = 255;
    /** Beyond any window. The layer is no larger than what shows. */
    private static final RectF ANYWHERE = new RectF(-1e5f, -1e5f, 1e5f, 1e5f);

    private final LynxBaseUI box;
    /** Android calls one of `draw` and `dispatchDraw`, and the first calls the second. */
    private boolean isInLayer;

    BoxView(Context context, LynxBaseUI box) {
        super(context);
        this.box = box;
    }

    /**
     * The view sees to it itself. What Android says here is no use: once a view without a `transform` is drawn, it says
     * `OPAQUE` to all of them, whatever their own opacity is. A box kept that, and showed at the next change in it though
     * its `opacity` was 0. So `alpha` asks for it as the view is drawn.
     */
    @Override
    protected boolean onSetAlpha(int ignored) {
        return true;
    }

    private int alpha() {
        return Math.round(getAlpha() * OPAQUE);
    }

    @Override
    public void draw(Canvas canvas) {
        int alpha = alpha();
        if (alpha == OPAQUE || isInLayer) {
            super.draw(canvas);
        } else if (alpha > 0) {
            int layer = openLayer(canvas, alpha);
            super.draw(canvas);
            closeLayer(canvas, layer);
        }
    }

    @Override
    protected void dispatchDraw(Canvas canvas) {
        int alpha = alpha();
        if (alpha == OPAQUE || isInLayer) {
            super.dispatchDraw(canvas);
        } else if (alpha > 0) {
            int layer = openLayer(canvas, alpha);
            super.dispatchDraw(canvas);
            closeLayer(canvas, layer);
        }
    }

    private int openLayer(Canvas canvas, int alpha) {
        isInLayer = true;
        RectF reach = new RectF(0, 0, getWidth(), getHeight());
        return canvas.saveLayerAlpha(isSkewed(box) || !addContent(box, reach) ? ANYWHERE : reach, alpha);
    }

    private void closeLayer(Canvas canvas, int layer) {
        canvas.restoreToCount(layer);
        isInLayer = false;
    }

    /**
     * Have `reach` hold what is in `ui` too, in the measures of the Android view that this is drawn in. False where nothing
     * tells how far that goes: Lynx keeps the size of a shadow to itself.
     */
    private static boolean addContent(LynxBaseUI ui, RectF reach) {
        int overflow = ui.getOverflow();
        if (overflow == LynxBaseUI.OVERFLOW_HIDDEN) {
            return true;
        }
        RectF inside = new RectF(reach);
        for (LynxBaseUI child : ui.getChildren()) {
            if (child instanceof UIShadowProxy || isSkewed(child)) {
                return false;
            }
            RectF part = new RectF(0, 0, child.getWidth(), child.getHeight());
            if (child.isFlatten()) {
                // Drawn by the same view as `ui`, and so is what it holds.
                part.offset(child.getLeft(), child.getTop());
                if (!addContent(child, part)) {
                    return false;
                }
            } else {
                View view = ((LynxUI<?>) child).getView();
                if (view == null || !addContent(child, part)) {
                    return false;
                }
                view.getMatrix().mapRect(part);
                part.offset(view.getLeft(), view.getTop());
            }
            inside.union(part);
        }
        if ((overflow & LynxBaseUI.OVERFLOW_X) != 0) {
            reach.left = inside.left;
            reach.right = inside.right;
        }
        if ((overflow & LynxBaseUI.OVERFLOW_Y) != 0) {
            reach.top = inside.top;
            reach.bottom = inside.bottom;
        }
        return true;
    }

    /** Lynx leans what is in such a box as it draws it, and no view knows of that. */
    private static boolean isSkewed(LynxBaseUI ui) {
        return ui.getSkewX() != 0 || ui.getSkewY() != 0;
    }
}

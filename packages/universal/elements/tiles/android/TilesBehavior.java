package dev.auwla.host;

import android.graphics.drawable.Drawable;
import android.graphics.drawable.LayerDrawable;
import android.view.View;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxFlattenUI;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.tasm.behavior.ui.utils.BackgroundDrawable;
import com.lynx.tasm.behavior.ui.utils.BackgroundManager;
import com.lynx.tasm.behavior.ui.utils.LynxBackground;

/**
 * Lynx's `<view>`, with the tiles of its background where they belong (`TiledDrawable`). It takes the place of Lynx's own
 * in an app whose styles repeat a background (`elements/tiles/about.ts`).
 *
 * Lynx has two kinds of view: one with an Android view of its own, and a flat one, which is drawn by the view around it.
 */
final class TilesBehavior extends Behavior {

    TilesBehavior() {
        // Drawn flat where it can be, and made on any thread, as Lynx's own.
        super("view", true, true);
    }

    @Override
    public LynxUI createUIWithParams(LynxContext context, Object params) {
        return new TiledView(context, params);
    }

    @Override
    public LynxFlattenUI createFlattenUIWithParams(LynxContext context, Object params) {
        return new FlatTiledView(context, params);
    }

    static final class TiledView extends BoxBehaviors.Box {

        TiledView(LynxContext context, Object params) {
            super(context, params);
        }

        @Override
        public void initialize() {
            super.initialize();
            LynxBackground background = new ViewBackground(this, mContext);
            background.setDrawableCallback(mDrawableCallback);
            setLynxBackground(background);
        }

        /** Lynx asks the background it made itself, which here draws nothing. */
        @Override
        public int getBackgroundColor() {
            return mLynxBackground.getBackgroundColor();
        }

        // Found by the name of the class, as in `BoxBehaviors`.

        public static final class $PropsSetter extends BoxBehaviors.Box.$PropsSetter {
        }

        public static final class $MethodInvoker extends BoxBehaviors.Box.$MethodInvoker {
        }
    }

    private static final class FlatTiledView extends LynxFlattenUI {

        FlatTiledView(LynxContext context, Object params) {
            super(context, params);
            LynxBackground background = new FlatBackground(context);
            background.setDrawableCallback(mDrawableCallback);
            background.setFontSize(mFontSize);
            setLynxBackground(background);
        }
    }

    /** The background of a view that has an Android view of its own, which draws it. */
    private static final class ViewBackground extends BackgroundManager {

        private final LynxUI<?> ui;

        ViewBackground(LynxUI<?> ui, LynxContext context) {
            super(ui, context);
            this.ui = ui;
        }

        @Override
        protected BackgroundDrawable createLayerDrawable() {
            BackgroundDrawable drawable = new TiledDrawable(mContext, mFontSize);
            View view = ui.getView();
            if (view != null) {
                // Under whatever the view has already, as Lynx does.
                Drawable before = view.getBackground();
                view.setBackground(null);
                view.setBackground(before == null ? drawable : new LayerDrawable(new Drawable[] {drawable, before}));
            }
            return drawable;
        }
    }

    private static final class FlatBackground extends LynxBackground {

        FlatBackground(LynxContext context) {
            super(context);
        }

        @Override
        protected BackgroundDrawable createLayerDrawable() {
            return new TiledDrawable(mContext, mFontSize);
        }
    }
}

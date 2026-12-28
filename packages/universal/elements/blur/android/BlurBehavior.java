package dev.auwla.host;

import android.content.Context;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.blur.LynxUIBlurView;

/**
 * Lynx's `<blur-view>`, which a view with `backdrop-filter: blur(…)` is (`elements/blur/blur.ts`), drawn by a
 * view that rests while nothing behind it moves (`RestingBlurView`).
 */
final class BlurBehavior extends Behavior {

    BlurBehavior() {
        super("blur-view");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new RestingBlur(context);
    }

    private static final class RestingBlur extends LynxUIBlurView<RestingBlurView> {

        RestingBlur(LynxContext context) {
            super(context);
            // To Lynx it is a view too.
            setLynxMask(Mask.inView(this, mDrawableCallback));
        }

        @Override
        protected RestingBlurView createBlurView(Context context) {
            return new RestingBlurView(context);
        }
    }
}

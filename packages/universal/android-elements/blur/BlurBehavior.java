package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.blur.BlurView;
import com.lynx.xelement.blur.LynxUIBlurView;

/** Lynx's `<blur-view>`, which a view with `backdrop-filter: blur(…)` is (`lynx/backdrop.ts`). */
final class BlurBehavior extends Behavior {

    BlurBehavior() {
        super("blur-view");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIBlurView<BlurView>(context);
    }
}

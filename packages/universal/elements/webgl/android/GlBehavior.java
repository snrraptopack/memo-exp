package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;

/** The way from a page to OpenGL, an element of Auwla's own that nobody sees (`elements/webgl/element-device.ts`). */
final class GlBehavior extends Behavior {

    GlBehavior() {
        super("auwla-webgl");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new GlUI(context);
    }
}

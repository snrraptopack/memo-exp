package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.svg.LynxUISVG;

/** Lynx's `<svg>` element, which draws an app's `<svg>` (`lynx/drawing.ts`). */
final class SvgBehavior extends Behavior {

    SvgBehavior() {
        super("svg");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUISVG(context);
    }
}

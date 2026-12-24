package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.svg.LynxUISVG;

/** Lynx's `<svg>` element, which draws an app's `<svg>` (`elements/svg/drawing.ts`). */
final class SvgBehavior extends Behavior {

    SvgBehavior() {
        super("svg");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        // Lynx's draws nothing on the emulator of a PC, without a word, so there it is another.
        return EmulatorSvg.isNeeded() ? EmulatorSvg.create(context) : new LynxUISVG(context);
    }
}

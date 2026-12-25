package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.ui.LynxUI;

/** `<canvas>`, an element of Auwla's own: Lynx has none (`elements/canvas/canvas.ts`). */
final class CanvasBehavior extends Behavior {

    CanvasBehavior() {
        super("auwla-canvas");
    }

    @Override
    public LynxUI createUI(LynxContext context) {
        return new CanvasUI(context);
    }
}

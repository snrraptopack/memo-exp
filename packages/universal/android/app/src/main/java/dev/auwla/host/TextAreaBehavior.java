package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.input.LynxUITextArea;
import com.lynx.xelement.input.LynxUITextAreaShadowNode;

/**
 * Lynx's `<textarea>` element, which `TextArea` is on a native page (`lynx/elements.ts`): several
 * lines of text. It comes from the same library as the one-line field (`TextFieldBehavior`).
 */
final class TextAreaBehavior extends Behavior {

    TextAreaBehavior() {
        super("textarea");
    }

    /** The field on the screen. */
    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUITextArea(context);
    }

    /** Its part in the layout, which makes it as tall as its text. */
    @Override
    public ShadowNode createShadowNode() {
        return new LynxUITextAreaShadowNode();
    }
}

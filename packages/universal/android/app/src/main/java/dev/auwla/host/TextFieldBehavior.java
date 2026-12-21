package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.input.LynxUIInput;
import com.lynx.xelement.input.LynxUIInputShadowNode;

/**
 * Lynx's `<input>` element, which `TextInput` is on a native page (`lynx/elements.ts`).
 *
 * Lynx's engine draws views, text, pictures and scrolling itself; its other elements come from the
 * XElement libraries and are registered by the app. This one and `TextAreaBehavior`'s are the only
 * ones an Auwla app uses, so the app takes only their library, and not the web view, video and
 * others that the full set brings.
 */
final class TextFieldBehavior extends Behavior {

    TextFieldBehavior() {
        super("input");
    }

    /** The field on the screen. */
    @Override
    public LynxUI createUI(LynxContext context) {
        return new LynxUIInput(context);
    }

    /** Its part in the layout, which measures it. */
    @Override
    public ShadowNode createShadowNode() {
        return new LynxUIInputShadowNode();
    }
}

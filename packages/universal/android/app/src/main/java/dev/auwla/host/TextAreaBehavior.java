package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;
import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.shadow.ShadowNode;
import com.lynx.tasm.behavior.ui.LynxUI;
import com.lynx.xelement.input.LynxUITextArea;
import com.lynx.xelement.input.LynxUITextAreaShadowNode;

/**
 * Lynx's `<textarea>` element, which `TextArea` is on a native page (`elements/form/text-field.ts`): several
 * lines of text. It comes from the same library as the one-line field (`TextFieldBehavior`).
 */
final class TextAreaBehavior extends Behavior {

    private final FieldFocus.Listener focus;

    /** `focus` hears of each time a field gets or loses the focus. */
    TextAreaBehavior(FieldFocus.Listener focus) {
        super("textarea");
        this.focus = focus;
    }

    /** The field on the screen. */
    @Override
    public LynxUI createUI(LynxContext context) {
        return FieldFocus.keep(new LynxUITextArea(context), focus);
    }

    /** Its part in the layout, which makes it as tall as its text. */
    @Override
    public ShadowNode createShadowNode() {
        return new LynxUITextAreaShadowNode();
    }
}

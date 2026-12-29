package dev.auwla.host;

import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.StylesDiffMap;
import com.lynx.xelement.input.LynxUITextArea;
import com.lynx.xelement.input.LynxUITextArea$$MethodInvoker;
import com.lynx.xelement.input.LynxUITextArea$$PropsSetter;

/**
 * A field for several lines of text: Lynx's own, which has a browser's keyboard (`FieldKeyboard`), and can show other letters
 * than were typed (`FieldLetters`).
 */
public final class TextAreaUI extends LynxUITextArea {

    private final FieldKeyboard keyboard = new FieldKeyboard();
    private String letters;

    TextAreaUI(LynxContext context) {
        super(context);
        setLynxMask(Mask.over(this, mDrawableCallback));
        keyboard.follow(null, mView);
    }

    @Override
    public void updatePropertiesInterval(StylesDiffMap changes) {
        super.updatePropertiesInterval(changes);
        keyboard.follow(changes, mView);
        letters = FieldLetters.read(changes, letters);
        FieldLetters.show(mView, letters);
    }

    /** Sets the attributes, as for Lynx's own field (`TextFieldUI`). */
    public static final class $PropsSetter extends LynxUITextArea$$PropsSetter {
    }

    /** Calls the methods, as for Lynx's own field. */
    public static final class $MethodInvoker extends LynxUITextArea$$MethodInvoker {
    }
}

package dev.auwla.host;

import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;

import com.lynx.tasm.behavior.LynxContext;
import com.lynx.tasm.behavior.StylesDiffMap;
import com.lynx.xelement.input.LynxUIInput;
import com.lynx.xelement.input.LynxUIInput$$MethodInvoker;
import com.lynx.xelement.input.LynxUIInput$$PropsSetter;

/**
 * A field for one line of text: Lynx's own, which tells the page of Enter each time, has a browser's keyboard
 * (`FieldKeyboard`), and can show other letters than were typed (`FieldLetters`).
 *
 * Lynx's own listener does nothing with Enter in a field that has no action for that key, and such is each one the app gives
 * no `enterkeyhint`. Android then goes on to the next field, and a form was never sent.
 */
public final class TextFieldUI extends LynxUIInput {

    private final FieldKeyboard keyboard = new FieldKeyboard();
    private String letters;

    TextFieldUI(LynxContext context) {
        super(context);
        setLynxMask(Mask.over(this, mDrawableCallback));
        keyboard.follow(null, mView);
        mView.setImeOptions(EditorInfo.IME_ACTION_DONE);
        mView.setOnEditorActionListener((field, action, key) -> onEnter(action, key));
    }

    /** Gives whether that was all: Android is not to leave the field or close the keyboard, as a browser does neither. */
    private boolean onEnter(int action, KeyEvent key) {
        // A real keyboard says it twice, as the key goes down and as it comes up.
        if (key == null || key.getAction() == KeyEvent.ACTION_DOWN) {
            onConfirm();
        }
        // The app asked for this one: `enterkeyhint="next"`.
        return action != EditorInfo.IME_ACTION_NEXT;
    }

    @Override
    public void updatePropertiesInterval(StylesDiffMap changes) {
        super.updatePropertiesInterval(changes);
        keyboard.follow(changes, mView);
        letters = FieldLetters.read(changes, letters);
        FieldLetters.show(mView, letters);
    }

    // Lynx looks for these two by the name of the class. Without them it goes through all the class's methods instead, to
    // find what each attribute is for.

    /** Sets the attributes, as for Lynx's own field. */
    public static final class $PropsSetter extends LynxUIInput$$PropsSetter {
    }

    /** Calls the methods, as for Lynx's own field. */
    public static final class $MethodInvoker extends LynxUIInput$$MethodInvoker {
    }
}

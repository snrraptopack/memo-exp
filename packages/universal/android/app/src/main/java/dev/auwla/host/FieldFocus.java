package dev.auwla.host;

import android.content.Context;
import android.view.View;
import android.view.inputmethod.InputMethodManager;

import com.lynx.tasm.behavior.ui.LynxUI;

/**
 * Has a text field keep the focus, and with it the keyboard, while Lynx moves it.
 *
 * Lynx may take a view out of the one it is in and put it into another, or back at another place, as a style of
 * something around it changes. Android takes the focus from a view that leaves, although it is back a moment later: the
 * keyboard then stays on the screen, and what the person types goes nowhere.
 *
 * So a field that loses the focus tells it to the page only after what is going on is over. Is it on the screen again by
 * then, and nothing else has the focus, it gets it back, and the page hears of neither.
 *
 * One that is gone for good, as with a page that was left, takes the keyboard with it, as in a browser. Android leaves the
 * keyboard on the screen, over a page with nothing to type into.
 */
final class FieldFocus implements View.OnFocusChangeListener, View.OnAttachStateChangeListener {

    /** Hears of each time a field gets or loses the focus, for the report of `auwla android --watch`. */
    interface Listener {
        void onFieldFocus(String what);
    }

    /** The field whose loss of the focus the page does not know of yet. There is one at most. */
    private static FieldFocus waiting;

    private final View field;

    /** Lynx's own listener, which tells the page. */
    private final View.OnFocusChangeListener lynx;

    private final Listener listener;

    /** Whether the field was taken off the screen since it lost the focus. */
    private boolean wasTakenOff;

    /** All the app shows, from when the field still was in it. */
    private View screen;

    private FieldFocus(View field, Listener listener) {
        this.field = field;
        this.lynx = field.getOnFocusChangeListener();
        this.listener = listener;
    }

    /** Have the field of `ui` keep the focus as it is moved. Gives `ui` back. */
    static <Field extends LynxUI<?>> Field keep(Field ui, Listener listener) {
        View field = ui.getView();
        FieldFocus focus = new FieldFocus(field, listener);
        field.setOnFocusChangeListener(focus);
        field.addOnAttachStateChangeListener(focus);
        return ui;
    }

    @Override
    public void onFocusChange(View view, boolean hasFocus) {
        if (hasFocus) {
            if (waiting == this) {
                // It has it back, and for the page it never lost it.
                waiting = null;
                listener.onFieldFocus("A text field has the focus again.");
                return;
            }
            // First that the one before lost it, as in a browser.
            tellPage();
            listener.onFieldFocus("A text field got the focus.");
            lynx.onFocusChange(view, true);
            return;
        }

        listener.onFieldFocus("A text field lost the focus.");
        tellPage();
        waiting = this;
        wasTakenOff = false;
        screen = view.getRootView();
        view.post(this::settle);
    }

    @Override
    public void onViewDetachedFromWindow(View view) {
        if (waiting == this) {
            wasTakenOff = true;
        }
    }

    /** It is on the screen again. At once, or Android would end what the keyboard has with it. */
    @Override
    public void onViewAttachedToWindow(View view) {
        if (waiting == this && wasTakenOff && takeBack()) {
            // The keyboard is asked for once Lynx is done with the page.
            view.post(this::showKeyboard);
        }
    }

    /** What took the focus is over: tell the page, unless the field was only moved. */
    private void settle() {
        if (waiting != this) {
            return;
        }
        if (wasTakenOff && takeBack()) {
            showKeyboard();
        } else {
            tellPage();
            if (!field.isAttachedToWindow() && !isTypedInto(screen)) {
                keyboard().hideSoftInputFromWindow(screen.getWindowToken(), 0);
            }
        }
    }

    /** Get the focus back, if the field can have it and no other field does. */
    private boolean takeBack() {
        return !isTypedInto(field.getRootView()) && field.isAttachedToWindow() && field.isEnabled() && field.requestFocus();
    }

    /** Whether a field in `screen` has the focus. */
    private static boolean isTypedInto(View screen) {
        View focused = screen.findFocus();
        return focused != null && focused.onCheckIsTextEditor();
    }

    private void showKeyboard() {
        if (field.isFocused()) {
            keyboard().showSoftInput(field, 0);
        }
    }

    private InputMethodManager keyboard() {
        return (InputMethodManager) field.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
    }

    /** Tell the page of the loss it does not know of yet, if there is one. */
    private static void tellPage() {
        FieldFocus lost = waiting;
        waiting = null;
        if (lost != null) {
            lost.lynx.onFocusChange(lost.field, false);
        }
    }
}

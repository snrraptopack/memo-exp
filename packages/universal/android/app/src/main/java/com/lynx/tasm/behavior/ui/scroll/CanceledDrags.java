package com.lynx.tasm.behavior.ui.scroll;

import android.view.View;
import android.view.ViewGroup;

/**
 * Has Lynx's scroll views know that a finger is gone when the phone takes a touch away from the app.
 *
 * A swipe from the edge, to go back, begins as a touch on the page. The phone then takes it over and cancels it for the
 * app. Lynx notes the finger as it comes down (`isUserDragging`), and forgets it only as it is lifted, not when the touch
 * is canceled. So the scroll view went on as if it was being dragged. Once the page moved by itself, as it does to show a
 * page where it was left, the next press counted as part of that drag, and nothing in the page heard of it: the first
 * press after every swipe back was lost.
 *
 * It is in Lynx's own package because that is the only place from which the note can be changed. Seen in Lynx 4.3.0.
 */
public final class CanceledDrags {

    private CanceledDrags() {}

    /** The phone canceled the touch: no finger drags `view` any more, nor any scroll view in it. */
    public static void forget(View view) {
        if (view instanceof AndroidScrollView) {
            ((AndroidScrollView) view).isUserDragging = false;
        }
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                forget(group.getChildAt(i));
            }
        }
    }
}

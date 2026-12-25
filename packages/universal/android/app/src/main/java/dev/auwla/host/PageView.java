package dev.auwla.host;

import android.content.Context;
import android.view.MotionEvent;
import android.view.ViewConfiguration;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.tasm.LynxView;
import com.lynx.tasm.LynxViewBuilder;
import com.lynx.tasm.behavior.event.EventTarget;
import com.lynx.tasm.behavior.ui.LynxBaseUI;
import com.lynx.tasm.behavior.ui.scroll.CanceledDrags;

/**
 * The view of the whole page. It keeps to what the page's CSS says with `touch-action`: which way a finger that comes
 * down on an element may scroll what the element is in.
 *
 * Lynx tells the page's code of a touch first, and then hands the touch to its scroll views. So a finger that drew on a
 * canvas moved the page along with it. Here the scroll views get no more of a touch once it moves a way that the element
 * has for itself. The page's code goes on hearing all of it.
 *
 * Lynx has `consume-slide-event` for this, but heeds it only after the first 10 dp, and a scroll view begins after 8.
 * It also does not stop at a scroll view in the element, which on the web scrolls as ever.
 *
 * https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action
 */
final class PageView extends LynxView {

    /** The attribute that says it, with `none`, `pan-x` or `pan-y` (`lynx/layout/touch-action.ts`). */
    private static final String TOUCH_ACTION = "touch-action";

    /** Which way a scroll view goes, as Lynx has it (`getScrollContainerDirection`). */
    private static final int ACROSS = -1;
    private static final int DOWN = 1;

    /** How far a finger goes before it counts as moving some way, in pixels: less than makes a scroll view begin. */
    private final float beginsAt;

    private float downX;
    private float downY;

    /** Whether the element under the finger has moves to the side, and up and down, for itself. */
    private boolean hasAcross;
    private boolean hasDown;

    /** Whether this touch has moved far enough to be one or the other. */
    private boolean isDecided;
    /** Whether the scroll views get no more of it. */
    private boolean isHeld;

    PageView(Context context, LynxViewBuilder builder) {
        super(context, builder);
        beginsAt = ViewConfiguration.get(context).getScaledTouchSlop() / 2f;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            isDecided = false;
            isHeld = false;
            findWhatItHas(event.getX(), event.getY());
        } else if (action == MotionEvent.ACTION_MOVE && !isDecided) {
            decide(Math.abs(event.getX() - downX), Math.abs(event.getY() - downY));
        }
        boolean handled = super.dispatchTouchEvent(event);
        if (isHeld && (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL)) {
            // The scroll views heard of the finger coming down, and not of it leaving.
            CanceledDrags.forget(this);
        }
        return handled;
    }

    @Override
    public boolean onInterceptTouchEvent(MotionEvent event) {
        return isHeld || super.onInterceptTouchEvent(event);
    }

    private void decide(float across, float down) {
        if (Math.max(across, down) > beginsAt) {
            isDecided = true;
            isHeld = across > down ? hasAcross : hasDown;
        }
    }

    /**
     * Ask the element under the finger, and all that it is in. As on the web, what is outside of a scroll view has no say
     * in how a finger scrolls that one.
     */
    private void findWhatItHas(float x, float y) {
        downX = x;
        downY = y;
        hasAcross = false;
        hasDown = false;
        if (getLynxContext() == null || getLynxContext().getLynxUIOwner().getRootUI() == null) {
            return;
        }
        boolean asksAcross = true;
        boolean asksDown = true;
        EventTarget at = getLynxContext().getLynxUIOwner().getRootUI().hitTest(x, y);
        while (at != null && (asksAcross || asksDown)) {
            if (at instanceof LynxBaseUI) {
                LynxBaseUI element = (LynxBaseUI) at;
                JavaOnlyMap said = element.getProps();
                String may = said.hasKey(TOUCH_ACTION) ? said.getString(TOUCH_ACTION) : null;
                if (may != null) {
                    hasAcross |= asksAcross && !may.equals("pan-x");
                    hasDown |= asksDown && !may.equals("pan-y");
                }
                if (element.isScrollContainer()) {
                    asksAcross &= element.getScrollContainerDirection() != ACROSS;
                    asksDown &= element.getScrollContainerDirection() != DOWN;
                }
            }
            at = at.parent() == at ? null : at.parent();
        }
    }
}

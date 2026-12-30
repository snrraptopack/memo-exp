package dev.auwla.host;

import android.view.MotionEvent;

import java.util.Locale;
import java.util.function.Consumer;

/**
 * Tells the PC how each touch went, as the phone saw it, while `auwla android --watch` runs: where the finger went down
 * and up, and how long the app needed for it. What the page heard of the same touch is told by the page itself
 * (`lynx/tree/touch-notes.ts`), so the two can be compared when a swipe or a press does nothing.
 */
final class TouchReport {

    private final Consumer<String> send;
    private final float density;

    private float downX;
    private float downY;
    private int moves;

    /** The longest the app took for one part of the touch, in milliseconds, and how long the first part waited. */
    private long longest;
    private long waited;

    TouchReport(Consumer<String> send, float density) {
        this.send = send;
        this.density = density;
    }

    /** One part of a touch, which the app took `took` milliseconds for after it `waited`. `leftOut`: the page was not told. */
    void add(MotionEvent event, long waited, long took, boolean leftOut) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            downX = event.getX();
            downY = event.getY();
            moves = 0;
            longest = 0;
            this.waited = waited;
        } else if (action == MotionEvent.ACTION_MOVE) {
            moves++;
        }
        longest = Math.max(longest, took);

        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            send.accept(String.format(Locale.ROOT,
                    "Touch, as the phone saw it: down at %.0f,%.0f, moved by %.0f,%.0f in %d steps, %s after %d ms. It waited %d ms, and the longest step took %d ms.%s",
                    downX / density, downY / density, (event.getX() - downX) / density, (event.getY() - downY) / density, moves,
                    action == MotionEvent.ACTION_UP ? "up" : "canceled", event.getEventTime() - event.getDownTime(),
                    this.waited, longest, leftOut ? " The page was not told of it, as it was still busy with the one before." : ""));
        }
    }
}

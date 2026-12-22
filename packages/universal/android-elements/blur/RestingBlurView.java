package dev.auwla.host;

import android.content.Context;
import android.view.View;

import com.lynx.xelement.blur.BlurView;

/**
 * Lynx's blur view, without its endless work.
 *
 * Lynx's looks before each frame whether what is behind it was drawn anew, and if so blurs it again and
 * draws itself. But it lies in what it looks at, so its own drawing counts as a change too: it blurred
 * the whole page again for every frame, for good, and left the phone no time to answer a finger.
 *
 * So a frame this view asked for itself is let by. What changed in that very frame would be missed, so
 * once things have come to rest it looks one last time.
 */
final class RestingBlurView extends BlurView {

    /** How long, in milliseconds, after the last frame let by things count as at rest. */
    private static final long REST = 80;

    /** Whether the coming frame is one this view asked for. */
    private boolean ownFrame;

    /** Whether the blur being drawn is the last look, after which none is needed. */
    private boolean lastLook;

    private final Runnable lookOnceMore = () -> {
        View behind = (View) getParent();
        if (behind != null) {
            lastLook = true;
            behind.invalidate();
        }
    };

    RestingBlurView(Context context) {
        super(context);
    }

    @Override
    public void invalidate() {
        super.invalidate();
        ownFrame = true;
    }

    @Override
    public boolean onPreDraw() {
        if (!ownFrame) {
            return super.onPreDraw();
        }

        ownFrame = false;
        // Lynx's constructor runs before this class has its fields.
        if (lookOnceMore != null) {
            removeCallbacks(lookOnceMore);
            if (!lastLook) {
                postDelayed(lookOnceMore, REST);
            }
        }
        lastLook = false;
        return true;
    }

    @Override
    protected void onDetachedFromWindow() {
        removeCallbacks(lookOnceMore);
        super.onDetachedFromWindow();
    }
}

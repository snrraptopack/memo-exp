package dev.auwla.host;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;

/**
 * Keeps the phone's own icons readable: the clock and the battery at the top, the buttons at the bottom.
 *
 * They lie over the page of an edge-to-edge app, and any page may be dark or light: a dark shop in a light app, a photo
 * at the top. So this looks at what the app has drawn under them, a moment after it drew, and has them dark on what is
 * light and light on what is dark. The app does nothing for it.
 *
 * An app that leaves the bars alone has its own background there, whose color is known (`MainActivity.showBackground`).
 */
final class BarIcons {

    /** How long after the app drew something to look, in milliseconds. One look for all that is drawn meanwhile. */
    private static final long LOOK_AFTER = 200;

    /** The strip under a bar is looked at as a few dots, each the middle color of its part. */
    private static final int DOTS = 8;

    private final Activity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());

    /** How high the bars are that lie over the page, in the screen's own pixels. 0 where there is none. */
    private int top;
    private int bottom;

    private boolean isDarkAtTop;
    private boolean isDarkAtBottom;
    private boolean willLook;

    BarIcons(Activity activity) {
        this.activity = activity;
        View whole = activity.getWindow().getDecorView();
        whole.getViewTreeObserver().addOnDrawListener(this::lookSoon);
    }

    /** The bars that lie over the page now. */
    void setBars(int top, int bottom) {
        this.top = top;
        this.bottom = bottom;
        lookSoon();
    }

    /** Show the icons for this background, until the next look. */
    void showOn(int background) {
        boolean dark = SystemBars.needsDarkIcons(background);
        show(dark, dark);
        lookSoon();
    }

    private void show(boolean darkAtTop, boolean darkAtBottom) {
        isDarkAtTop = darkAtTop;
        isDarkAtBottom = darkAtBottom;
        SystemBars.drawBehind(activity, darkAtTop, darkAtBottom);
    }

    private void lookSoon() {
        if (!willLook && (top > 0 || bottom > 0)) {
            willLook = true;
            handler.postDelayed(this::lookAtTop, LOOK_AFTER);
        }
    }

    private void lookAtTop() {
        // What is drawn from here on gets a look of its own.
        willLook = false;
        View whole = activity.getWindow().getDecorView();
        look(new Rect(0, 0, whole.getWidth(), top), isDarkAtTop, (darkAtTop) ->
                look(new Rect(0, whole.getHeight() - bottom, whole.getWidth(), whole.getHeight()), isDarkAtBottom, (darkAtBottom) -> {
                    if (darkAtTop != isDarkAtTop || darkAtBottom != isDarkAtBottom) {
                        show(darkAtTop, darkAtBottom);
                    }
                }));
    }

    private interface Answer {
        void give(boolean needsDarkIcons);
    }

    /** Tell `answer` whether icons over `strip` must be dark, or `now` when it can't be seen. */
    private void look(Rect strip, boolean now, Answer answer) {
        Window window = activity.getWindow();
        if (strip.isEmpty() || activity.isDestroyed() || !window.getDecorView().isAttachedToWindow()) {
            answer.give(now);
            return;
        }
        try {
            // The app's own window only: the phone's icons are not in it.
            Bitmap dots = Bitmap.createBitmap(DOTS, 1, Bitmap.Config.ARGB_8888);
            PixelCopy.request(window, strip, dots, (result) ->
                    answer.give(result == PixelCopy.SUCCESS ? SystemBars.needsDarkIcons(middleColor(dots)) : now), handler);
        } catch (IllegalArgumentException error) {
            // The window has nothing to show yet, or no more, as while the app goes behind another.
            answer.give(now);
        }
    }

    private static int middleColor(Bitmap dots) {
        int red = 0;
        int green = 0;
        int blue = 0;
        for (int i = 0; i < DOTS; i++) {
            int dot = dots.getPixel(i, 0);
            red += Color.red(dot);
            green += Color.green(dot);
            blue += Color.blue(dot);
        }
        return Color.rgb(red / DOTS, green / DOTS, blue / DOTS);
    }
}

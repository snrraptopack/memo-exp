package dev.auwla.host;

import android.app.Activity;
import android.view.MotionEvent;

/**
 * In a released app, nothing: it shows the bundle it was published with. The class that follows
 * the PC while the app is worked on is in `app/src/debug/`, and is no part of a release.
 */
final class LiveUpdates {

    LiveUpdates(Activity activity) {}

    byte[] bundle() {
        return null;
    }

    void start() {}

    void stop() {}

    void pageShown() {}

    void close() {}

    String history() {
        return null;
    }

    void keepHistory(String pages) {}

    void touched(MotionEvent event, long waited, long took, boolean leftOut) {}

    void fieldFocus(String what) {}

    void note(String text) {}
}

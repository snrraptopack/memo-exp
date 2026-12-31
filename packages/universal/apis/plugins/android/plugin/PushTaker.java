package dev.auwla.plugin;

import android.content.Context;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/**
 * Asks the app's plugins whether one of them takes a push message in place of its notification (`Plugin.onPush`). The app's part
 * of a plugin, as `PluginRunner` is.
 *
 * The app may be closed, so each plugin asked is a new one, with no screen and no page. Whatever one does wrong, the answer is no,
 * and the person still gets the notification.
 */
public final class PushTaker {

    private static final String TAG = "Auwla";

    /** For all of them together. Android gives whoever takes a message ten seconds, and the notification must still fit in. */
    private static final long LONGEST_MS = 5_000;

    private final Context context;
    private final String message;
    private final long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(LONGEST_MS);
    private boolean taken = false;

    public PushTaker(Context context, JSONObject message) {
        this.context = context;
        this.message = message.toString();
    }

    /**
     * Ask the plugin `name`, unless one before it took the message, or used up the time: it would begin to ring beside the
     * notification. Not for the screen's thread, which this keeps waiting.
     */
    public PushTaker ask(String name, Supplier<Plugin> make) {
        if (taken || System.nanoTime() - end >= 0) {
            return this;
        }

        AtomicBoolean took = new AtomicBoolean();
        CountDownLatch done = new CountDownLatch(1);
        Thread asked = new Thread(() -> {
            try {
                took.set(make.get().onPush(context, copy()));
            } catch (Throwable error) {
                // An Error too, such as a stack that is full: this message may be the one that matters.
                Log.e(TAG, "The plugin " + name + " failed at a push message, so its notification is shown.", error);
            } finally {
                done.countDown();
            }
        }, "plugin-" + name + "-push");
        asked.start();

        try {
            if (done.await(end - System.nanoTime(), TimeUnit.NANOSECONDS)) {
                taken = took.get();
            } else {
                Log.e(TAG, "The plugin " + name + " took longer than " + LONGEST_MS / 1000 + " seconds at a push message, so its notification is shown. "
                        + "onPush() only starts what takes time, such as a service.");
                asked.interrupt();
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
        return this;
    }

    /** Whether one of them took it. */
    public boolean took() {
        return taken;
    }

    /** One of the plugin's own, which it may change. */
    private JSONObject copy() throws JSONException {
        return new JSONObject(message);
    }
}

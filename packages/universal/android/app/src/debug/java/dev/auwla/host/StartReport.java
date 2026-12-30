package dev.auwla.host;

import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Tells the PC how long the app took to show its page, and what it was doing whenever its screen stood
 * still, while `auwla android --watch` runs. An app draws and answers touches on one thread, its main
 * thread. While something holds that thread, nothing moves, and after five seconds Android says that the
 * app "isn't responding".
 *
 * A thread of its own asks the main thread for a sign of life all the time. When none comes, it looks
 * which code the main thread is in, over and over, and reports the places it was in most.
 */
final class StartReport {

    /** How often the main thread is asked, and looked at while it does not answer, in milliseconds. */
    private static final long ASK_EVERY = 50;

    /** How long without an answer counts as standing still. */
    private static final long STANDS_STILL = 400;

    /** A long stop is reported before its end too, as Android may close the app before that. */
    private static final long REPORT_EVERY = 3_000;

    /** How much of a place in the code is told: its innermost calls. */
    private static final int CALLS = 40;

    /** How many places are told of one stop. */
    private static final int PLACES = 3;

    /** Whether this process showed a page before. Only the first one includes the start of the app itself. */
    private static boolean startedBefore = false;

    private final Consumer<String> send;
    private final Handler main = new Handler(Looper.getMainLooper());

    /** When the app was opened, when its screen was made, and when its bundle was asked for and there. */
    private final long opened;
    private final long made = SystemClock.elapsedRealtime();
    private volatile long asked;
    private volatile long received;

    /** When the main thread last answered. */
    private volatile long answered = made;
    private volatile boolean stopped = false;

    /** `send` gives the PC a text. It is called on threads other than the main one. */
    StartReport(Consumer<String> send) {
        this.send = send;
        this.opened = startedBefore ? made : Process.getStartElapsedRealtime();
        startedBefore = true;

        Thread watcher = new Thread(this::watch, "auwla-start-report");
        watcher.setDaemon(true);
        watcher.start();
    }

    void bundleAsked() {
        asked = SystemClock.elapsedRealtime();
    }

    void bundleReceived() {
        received = SystemClock.elapsedRealtime();
    }

    /** The page is on the screen. */
    void pageShown() {
        long shown = SystemClock.elapsedRealtime();
        String text = String.format(Locale.ROOT,
                "The app showed its page after %.1f s: %.1f s to open, %.1f s for its screen, %.1f s to get the bundle, %.1f s for the page itself.",
                seconds(opened, shown), seconds(opened, made), seconds(made, asked), seconds(asked, received), seconds(received, shown));
        new Thread(() -> send.accept(text), "auwla-report").start();
    }

    void stop() {
        stopped = true;
    }

    private static double seconds(long from, long to) {
        return (to - from) / 1000.0;
    }

    private void watch() {
        // How often the main thread was seen in each place, since it last answered.
        Map<String, Integer> places = new HashMap<>();
        long reported = 0;

        while (!stopped) {
            long asking = SystemClock.elapsedRealtime();
            main.post(() -> answered = SystemClock.elapsedRealtime());
            // Wait for the answer, looking at the main thread meanwhile.
            while (!stopped && answered < asking) {
                SystemClock.sleep(ASK_EVERY);
                long still = SystemClock.elapsedRealtime() - asking;
                if (answered < asking && still > ASK_EVERY) {
                    places.merge(placeOfMainThread(), 1, Integer::sum);
                    if (still - reported > REPORT_EVERY) {
                        reported = still;
                        report("The app's screen has stood still for %.1f s so far", still, places);
                    }
                }
            }

            long stood = answered - asking;
            if (!stopped && stood > STANDS_STILL && !places.isEmpty()) {
                report("The app's screen stood still for %.1f s", stood, places);
            }
            places.clear();
            reported = 0;
            SystemClock.sleep(ASK_EVERY);
        }
    }

    /** Say how long the screen stood still, and the places the main thread was in most meanwhile. */
    private void report(String what, long still, Map<String, Integer> places) {
        int looks = 0;
        for (int times : places.values()) {
            looks += times;
        }

        List<Map.Entry<String, Integer>> most = new ArrayList<>(places.entrySet());
        most.sort((one, other) -> other.getValue() - one.getValue());
        StringBuilder text = new StringBuilder(String.format(Locale.ROOT, what, still / 1000.0)).append(". It was here:\n");
        for (Map.Entry<String, Integer> place : most.subList(0, Math.min(PLACES, most.size()))) {
            text.append(place.getKey())
                    .append(String.format(Locale.ROOT, "    (%d of %d looks)\n\n", place.getValue(), looks));
        }
        send.accept(text.toString());
    }

    /** The code the main thread is in now, the innermost call first, one on each line. */
    private String placeOfMainThread() {
        StackTraceElement[] calls = main.getLooper().getThread().getStackTrace();
        StringBuilder place = new StringBuilder();
        for (int index = 0; index < Math.min(CALLS, calls.length); index++) {
            place.append("    ").append(calls[index]).append('\n');
        }
        return place.toString();
    }
}

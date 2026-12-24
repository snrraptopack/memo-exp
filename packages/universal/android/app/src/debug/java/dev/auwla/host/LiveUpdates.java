package dev.auwla.host;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Shows each change to the app as it is saved, while `auwla android --watch` runs on the PC. The
 * PC gives the app's bundle over the cable (`src/android/live-updates.ts`):
 *
 * - The page starts with the PC's bundle, rather than the one the app was installed with.
 * - The app then asks for the next one, and starts its screen again when there is one, on the page
 *   the person was on.
 * - It tells the PC how long the start took, and where the app stood still (`StartReport`), why it closed the last
 *   time (`LastEnd`), how each touch went (`TouchReport`), and what else the page or Lynx has to say (`note`).
 *
 * Only in builds for trying the app, and only in those made with `--watch`. A released app has
 * another class by this name, which does nothing (`app/src/release/`).
 */
final class LiveUpdates {

    private static final String TAG = "Auwla";

    /** The answer's header that names the bundle. */
    private static final String VERSION = "X-Auwla-Version";

    /** How long the PC may take to answer. It holds a question for the next bundle for 20 seconds. */
    private static final int CONNECT_TIMEOUT = 2_000;
    private static final int READ_TIMEOUT = 30_000;

    /** How much of what led to a change of the focus is told. */
    private static final int FOCUS_CALLS = 45;

    /** How long to wait before asking again, when the PC did not answer. */
    private static final int RETRY_AFTER = 1_000;

    /**
     * The pages the person went through, as the page said (`lynx/page.ts`, `StartData.history`).
     * It outlives the screen, which is made anew for each bundle.
     */
    private static volatile String history = "";

    /** Sends the notes, one after the other. A thread of the system's own kind would keep the app from ending. */
    private static final ExecutorService NOTES = Executors.newSingleThreadExecutor(work -> {
        Thread thread = new Thread(work, "auwla-notes");
        thread.setDaemon(true);
        return thread;
    });

    private final Activity activity;

    /** The port of the phone that leads to the PC, or 0 in an app built without `--watch`. */
    private final int port;

    /** The last bundle the PC gave, for when the app is opened without it. */
    private final File kept;

    /** The bundle the page started with, once it is known. Empty for the one in the app. */
    private volatile String shown;

    /** Tells the PC how the start went. Null in an app built without `--watch`. */
    private final StartReport report;

    /** Tells the PC how each touch went. Null in an app built without `--watch`. */
    private final TouchReport touches;

    /** Asks for the next bundle while the app is in front. */
    private Watcher watcher;

    LiveUpdates(Activity activity) {
        this.activity = activity;
        this.port = activity.getResources().getInteger(R.integer.auwla_watch_port);
        this.kept = new File(activity.getCacheDir(), "live.bundle");
        this.report = port == 0 ? null : new StartReport(this::tell);
        this.touches = port == 0 ? null
                : new TouchReport(this::note, activity.getResources().getDisplayMetrics().density);
        if (port != 0) {
            LastEnd.followErrors(activity.getApplicationContext());
            new Thread(() -> LastEnd.tellTo(activity.getApplicationContext(), this::tell), "auwla-last-end").start();
        }
    }

    /**
     * The bundle to show in place of the app's own, or null for that one: the PC's, or the last one
     * it gave when it does not answer. Takes a while, so not on the screen's thread.
     */
    byte[] bundle() {
        if (port == 0) {
            return null;
        }

        report.bundleAsked();
        try {
            return fetchBundle();
        } finally {
            report.bundleReceived();
        }
    }

    private byte[] fetchBundle() {
        try {
            HttpURLConnection connection = ask("bundle", "");
            try (InputStream answer = connection.getInputStream()) {
                byte[] bundle = readAll(answer);
                Files.write(kept.toPath(), bundle);
                shown = connection.getHeaderField(VERSION);
                return bundle;
            } finally {
                connection.disconnect();
            }
        } catch (IOException error) {
            Log.i(TAG, "The PC gave no bundle, so the last one is shown: " + error.getMessage());
        }

        shown = "";
        try {
            return isKept() ? Files.readAllBytes(kept.toPath()) : null;
        } catch (IOException error) {
            return null;
        }
    }

    /** Whether there is a bundle from the PC newer than the installed app. */
    private boolean isKept() {
        try {
            long installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).lastUpdateTime;
            return kept.lastModified() > installed;
        } catch (PackageManager.NameNotFoundException error) {
            // An app always finds itself.
            throw new IllegalStateException(error);
        }
    }

    /** The app is in front: follow the PC's changes. */
    void start() {
        if (port != 0) {
            watcher = new Watcher();
            watcher.start();
        }
    }

    /** The app was left: it asks again when it is back. */
    void stop() {
        if (watcher != null) {
            watcher.stopped = true;
            watcher = null;
        }
    }

    /** The page is on the screen for the first time. */
    void pageShown() {
        if (report != null) {
            report.pageShown();
        }
    }

    /** The screen has gone. */
    void close() {
        if (report != null) {
            report.stop();
        }
    }

    /** One part of a touch: how long it waited and took, and whether the page was not told of it. */
    void touched(MotionEvent event, long waited, long took, boolean leftOut) {
        if (touches != null) {
            touches.add(event, waited, took, leftOut);
        }
    }

    /** A text field got or lost the focus: when, and what had it do so. */
    void fieldFocus(String what) {
        if (port == 0) {
            return;
        }
        StringBuilder text = new StringBuilder(what);
        text.append(" At ").append(SystemClock.uptimeMillis()).append(" ms, by:");
        StackTraceElement[] calls = new Throwable().getStackTrace();
        // The first ones are this and `FieldFocus` itself.
        for (int index = 2; index < Math.min(calls.length, FOCUS_CALLS); index++) {
            text.append("\n    ").append(calls[index]);
        }
        note(text.toString());
    }

    /** Something the page or Lynx has to say, for the report. Called on any thread. */
    void note(String text) {
        if (port != 0) {
            NOTES.execute(() -> tell(text));
        }
    }

    /** Give the PC a text about how the app does. It is only of use there, so none to take it is no matter. */
    private void tell(String text) {
        try {
            HttpURLConnection connection = ask("report", "");
            try {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                try (OutputStream body = connection.getOutputStream()) {
                    body.write(text.getBytes(StandardCharsets.UTF_8));
                }
                connection.getResponseCode();
            } finally {
                connection.disconnect();
            }
        } catch (IOException error) {
            Log.i(TAG, text);
        }
    }

    /** What the page is to open on, for its start data. Null in an app built without `--watch`. */
    String history() {
        return port == 0 ? null : history;
    }

    /** The page says which pages the person went through. */
    void keepHistory(String pages) {
        history = pages;
    }

    /** Asks the PC for a bundle after the one shown, until there is one or the app is left. */
    private final class Watcher extends Thread {

        volatile boolean stopped = false;

        Watcher() {
            super("auwla-live-updates");
            setDaemon(true);
        }

        @Override
        public void run() {
            while (!stopped) {
                try {
                    // Until the page has its bundle, there is none to compare with.
                    if (shown != null && hasNext(shown)) {
                        activity.runOnUiThread(this::showNext);
                        return;
                    }
                    if (shown == null) {
                        Thread.sleep(RETRY_AFTER);
                    }
                } catch (IOException error) {
                    // The cable is out, or the PC no longer watches. Either may come back.
                    try {
                        Thread.sleep(RETRY_AFTER);
                    } catch (InterruptedException interrupted) {
                        return;
                    }
                } catch (InterruptedException interrupted) {
                    return;
                }
            }
        }

        /** Make the screen anew, which starts with the PC's bundle. */
        private void showNext() {
            if (!stopped && !activity.isFinishing() && !activity.isDestroyed()) {
                activity.recreate();
            }
        }
    }

    /** Whether the PC has another bundle than `version`. It answers once it has, or after a while. */
    private boolean hasNext(String version) throws IOException {
        HttpURLConnection connection = ask("next", version);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK && status != HttpURLConnection.HTTP_NO_CONTENT) {
                throw new IOException("it answered " + status);
            }
            return status == HttpURLConnection.HTTP_OK;
        } finally {
            connection.disconnect();
        }
    }

    /**
     * A question to the PC, with the bundle shown and which app asks: several apps on one phone may
     * be built with `--watch`, and the PC has the bundle of one.
     */
    private HttpURLConnection ask(String question, String version) throws IOException {
        URL url = new URL("http://localhost:" + port + "/" + question
                + "?app=" + URLEncoder.encode(activity.getPackageName(), "UTF-8")
                + "&shown=" + URLEncoder.encode(version, "UTF-8"));
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(CONNECT_TIMEOUT);
        connection.setReadTimeout(READ_TIMEOUT);
        connection.setUseCaches(false);
        return connection;
    }

    private static byte[] readAll(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }
}

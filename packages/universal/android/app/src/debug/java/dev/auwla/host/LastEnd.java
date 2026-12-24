package dev.auwla.host;

import android.annotation.TargetApi;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/**
 * Tells the PC why the app closed the last time, while `auwla android --watch` runs. An app that crashes has no time to
 * say so itself. Android keeps the reason (from version 11), so the app asks for it at its next start.
 *
 * https://developer.android.com/reference/android/app/ApplicationExitInfo
 */
final class LastEnd {

    /** Where the time of the last end that was told is kept, so each is told once. */
    private static final String KEPT_IN = "auwla-last-end";
    private static final String TOLD_UNTIL = "told-until";

    /** The error of Java code that closed the app. Android keeps only that there was one. */
    private static final String JAVA_ERROR = "java-error";

    /** How many of the last ends are looked at. */
    private static final int ENDS = 5;

    /** How much of Android's own account is told, in characters. Which code ran comes first in it. */
    private static final int ACCOUNT_LENGTH = 60_000;

    /** The shortest piece of text worth telling of an account that is not all text. */
    private static final int SHORTEST_TEXT = 4;

    private static boolean followsErrors = false;

    private LastEnd() {}

    /** Keep the error when Java code closes the app, for the next start to tell. */
    static synchronized void followErrors(Context context) {
        if (followsErrors) {
            return;
        }
        followsErrors = true;

        SharedPreferences kept = keptIn(context);
        Thread.UncaughtExceptionHandler android = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            // `commit` writes it before it returns. The app is gone right after this.
            kept.edit().putString(JAVA_ERROR, "In the thread " + thread.getName() + ":\n" + Log.getStackTraceString(error)).commit();
            if (android != null) {
                android.uncaughtException(thread, error);
            }
        });
    }

    /** Give `tell` a text for each end that was not told yet. Reads files, so not on the screen's thread. */
    static void tellTo(Context context, Consumer<String> tell) {
        SharedPreferences kept = keptIn(context);
        String error = kept.getString(JAVA_ERROR, null);
        if (error != null) {
            tell.accept("The app closed because of an error in its Java code. " + error);
            kept.edit().remove(JAVA_ERROR).apply();
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            tellEnds(context, kept, tell);
        }
    }

    @TargetApi(Build.VERSION_CODES.R)
    private static void tellEnds(Context context, SharedPreferences kept, Consumer<String> tell) {
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        // By the app's own id: Android gives a new app the number of one that was removed, with how that one ended.
        List<ApplicationExitInfo> ends = manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, ENDS);

        long toldUntil = kept.getLong(TOLD_UNTIL, 0);
        long newest = toldUntil;
        for (ApplicationExitInfo end : ends) {
            if (end.getTimestamp() > toldUntil) {
                tell.accept(describe(end));
                newest = Math.max(newest, end.getTimestamp());
            }
        }
        kept.edit().putLong(TOLD_UNTIL, newest).apply();
    }

    @TargetApi(Build.VERSION_CODES.R)
    private static String describe(ApplicationExitInfo end) {
        String at = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new Date(end.getTimestamp()));
        // Android gives the memory in kilobytes.
        String text = String.format(Locale.ROOT,
                "The app closed at %s: %s. Android says: %s (status %d). It used %d MB of memory.",
                at, reasonOf(end.getReason()), end.getDescription(), end.getStatus(), end.getRss() / 1024);
        String account = accountOf(end);
        return account.isEmpty() ? text : text + "\n" + account;
    }

    @TargetApi(Build.VERSION_CODES.R)
    private static String reasonOf(int reason) {
        switch (reason) {
            case ApplicationExitInfo.REASON_CRASH:
                return "an error in its Java code";
            case ApplicationExitInfo.REASON_CRASH_NATIVE:
                return "a crash in native code, such as Lynx's own";
            case ApplicationExitInfo.REASON_ANR:
                return "it did not respond";
            case ApplicationExitInfo.REASON_LOW_MEMORY:
                return "the phone was short of memory";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE:
                return "it used too much of the phone";
            case ApplicationExitInfo.REASON_SIGNALED:
                return "the system ended it with a signal";
            case ApplicationExitInfo.REASON_EXIT_SELF:
                return "it ended itself";
            case ApplicationExitInfo.REASON_USER_REQUESTED:
                return "the person closed it, or a new version was installed";
            default:
                return "reason " + reason;
        }
    }

    /**
     * What Android wrote down about a crash in native code or an app that did not respond: which code each thread was
     * in. Empty when there is none. The account of a native crash is not all text, so its texts are picked out.
     */
    @TargetApi(Build.VERSION_CODES.R)
    private static String accountOf(ApplicationExitInfo end) {
        try (InputStream input = end.getTraceInputStream()) {
            return input == null ? "" : textsIn(input);
        } catch (IOException error) {
            return "Its account could not be read: " + error.getMessage();
        }
    }

    /** The pieces of readable text in `input`, one on each line. */
    static String textsIn(InputStream input) throws IOException {
        StringBuilder texts = new StringBuilder();
        ByteArrayOutputStream piece = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while (texts.length() < ACCOUNT_LENGTH && (read = input.read(buffer)) != -1) {
            for (int index = 0; index < read; index++) {
                byte character = buffer[index];
                if (character == '\t' || character >= ' ' && character < 127) {
                    piece.write(character);
                } else {
                    endPiece(piece, texts);
                }
            }
        }
        endPiece(piece, texts);
        return texts.toString();
    }

    private static void endPiece(ByteArrayOutputStream piece, StringBuilder texts) {
        if (piece.size() >= SHORTEST_TEXT) {
            texts.append("    ").append(new String(piece.toByteArray(), StandardCharsets.US_ASCII)).append('\n');
        }
        piece.reset();
    }

    private static SharedPreferences keptIn(Context context) {
        return context.getSharedPreferences(KEPT_IN, Context.MODE_PRIVATE);
    }
}

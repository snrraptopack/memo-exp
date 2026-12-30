package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/**
 * The app's screen, as the native APIs use it (`NativeApi`). Some of what a phone does takes a while,
 * and Android gives the answer to the screen itself: whether the person allowed something, which
 * picture they chose in another app. This hands each answer to the API that asked. Used on the
 * screen's own thread.
 */
final class AppScreen {

    /** The event that tells the page of something it did not just ask for (`lynx/host/host-calls.ts`). */
    private static final String EVENT = "host-event";

    /** What someone who opens the app from outside brings with them: the page to open it at, `/alert/7`. */
    static final String OPEN_AT = "dev.auwla.open";
    /** What a button of a notification brings too: that notification's tag. Android takes it away for a press beside the button only. */
    static final String TAKES_AWAY = "dev.auwla.takes-away";

    /** What another app gave back: whether the person went through with it, and with what. */
    interface Result {
        /** `data` is null when there is none. */
        void give(boolean done, Intent data);
    }

    private final Activity activity;
    private final HostCalls.Events events;

    /** What the person said no to at least once, by the permission's name. Android does not say. */
    private final SharedPreferences refused;

    /** Who waits for an answer, by the number Android gives back with it. */
    private final Map<Integer, Runnable> permissionsAsked = new HashMap<>();
    private final Map<Integer, Result> appsOpened = new HashMap<>();
    private int lastRequest = 0;

    /** Who wants to know when the app is opened again from outside, as by a notification. */
    private final List<Predicate<Intent>> openings = new ArrayList<>();

    /** Who wants to know each time the person has answered a question for permission. */
    private final List<Runnable> answers = new ArrayList<>();

    AppScreen(Activity activity, HostCalls.Events events) {
        this.activity = activity;
        this.events = events;
        this.refused = activity.getSharedPreferences("auwla-permissions", Context.MODE_PRIVATE);
    }

    Activity activity() {
        return activity;
    }

    /** Whether the person allows `permission`, such as `Manifest.permission.CAMERA`. */
    boolean allows(String permission) {
        if (permission.equals(Manifest.permission.POST_NOTIFICATIONS)) {
            // They can turn these off without the permission, and before Android 13 there was none.
            return ((NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE)).areNotificationsEnabled();
        }
        return activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * As the web says it: `granted`, `prompt` while asking shows the person a question, or `denied`
     * when it would show nothing, and only the phone's settings can change it.
     */
    String stateOf(String permission) {
        if (allows(permission)) {
            return "granted";
        }
        if (permission.equals(Manifest.permission.POST_NOTIFICATIONS) && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return "denied";
        }
        // Android wants a second question explained, and says so (`shouldShow…`) after the first no. It says no such thing
        // before that, nor after the second no, when it asks no more. A question put away unanswered is no answer.
        boolean asksNoMore = refused.getBoolean(permission, false) && !activity.shouldShowRequestPermissionRationale(permission);
        return asksNoMore ? "denied" : "prompt";
    }

    /**
     * Ask the person for `permissions`, which `api` needs, then run `then`, which looks at what they
     * allowed (`allows`). Someone who said no before is first told what the app wants it for, if its
     * `native.config.ts` says that (`reasons`). Android shows nothing when it asks no more.
     */
    void ask(String api, String[] permissions, Runnable then) {
        String reason = NativeApis.reasonFor(api);
        boolean saidNo = false;
        for (String permission : permissions) {
            saidNo |= activity.shouldShowRequestPermissionRationale(permission);
        }
        if (reason == null || !saidNo) {
            request(permissions, then);
            return;
        }
        new AlertDialog.Builder(activity)
                .setMessage(reason)
                .setPositiveButton(android.R.string.ok, (dialog, button) -> request(permissions, then))
                .setNegativeButton(android.R.string.cancel, (dialog, button) -> then.run())
                .setOnCancelListener((dialog) -> then.run())
                .show();
    }

    private void request(String[] permissions, Runnable then) {
        int request = ++lastRequest;
        permissionsAsked.put(request, () -> {
            SharedPreferences.Editor kept = refused.edit();
            for (String permission : permissions) {
                if (allows(permission)) {
                    kept.remove(permission);
                } else if (activity.shouldShowRequestPermissionRationale(permission)) {
                    kept.putBoolean(permission, true);
                }
            }
            kept.apply();
            then.run();
            for (Runnable listener : answers) {
                listener.run();
            }
        });
        activity.requestPermissions(permissions, request);
    }

    /** Hear of each time the person has answered a question for permission. */
    void onAnswered(Runnable listener) {
        answers.add(listener);
    }

    /** Open another app with `intent`, and get what it gives back. False when the phone has none. */
    boolean open(Intent intent, Result then) {
        int request = ++lastRequest;
        appsOpened.put(request, then);
        try {
            activity.startActivityForResult(intent, request);
            return true;
        } catch (ActivityNotFoundException error) {
            appsOpened.remove(request);
            return false;
        }
    }

    /** Tell the page something of the API called `api`. `value` is what an answer may hold. */
    void tell(String api, Object value) {
        JavaOnlyMap event = new JavaOnlyMap();
        event.putString("api", api);
        event.put("value", value);

        JavaOnlyArray arguments = new JavaOnlyArray();
        arguments.pushMap(event);
        events.send(EVENT, arguments);
    }

    /** What opens the app at `path`, one of its pages, or as it is when that is empty: for a notification. */
    static Intent opening(Context context, String path) {
        // Back to the screen as it is, not a new one over it.
        return new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(OPEN_AT, path);
    }

    /** Hear of each time the app is opened again while it runs. `listener` says whether it saw to it. */
    void onOpenedAgain(Predicate<Intent> listener) {
        openings.add(listener);
    }

    // ---- What Android tells the screen (`MainActivity`) --------------------------------------

    void permissionsAnswered(int request) {
        Runnable then = permissionsAsked.remove(request);
        if (then != null) {
            then.run();
        }
    }

    void appAnswered(int request, int result, Intent data) {
        Result then = appsOpened.remove(request);
        if (then != null) {
            then.give(result == Activity.RESULT_OK, data);
        }
    }

    /** Someone outside the app opened it with `intent`, whether it ran before or not. */
    void opened(Intent intent) {
        String tag = intent.getStringExtra(TAKES_AWAY);
        if (tag != null) {
            activity.getSystemService(NotificationManager.class).cancel(tag, 0);
        }
    }

    /** Whether one of the APIs saw to it. */
    boolean openedAgain(Intent intent) {
        return openings.stream().anyMatch((listener) -> listener.test(intent));
    }
}

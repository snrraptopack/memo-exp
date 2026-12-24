package dev.auwla.host;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The app's screen, as the native APIs use it (`NativeApi`). Some of what a phone does takes a while,
 * and Android gives the answer to the screen itself: whether the person allowed something, which
 * picture they chose in another app. This hands each answer to the API that asked. Used on the
 * screen's own thread.
 */
final class AppScreen {

    /** The event that tells the page of something it did not just ask for (`lynx/host/host-calls.ts`). */
    private static final String EVENT = "host-event";

    /** What another app gave back: whether the person went through with it, and with what. */
    interface Result {
        /** `data` is null when there is none. */
        void give(boolean done, Intent data);
    }

    private final Activity activity;
    private final HostCalls.Events events;

    /** Who waits for an answer, by the number Android gives back with it. */
    private final Map<Integer, Runnable> permissionsAsked = new HashMap<>();
    private final Map<Integer, Result> appsOpened = new HashMap<>();
    private int lastRequest = 0;

    /** Who wants to know when the app is opened again from outside, as by a notification. */
    private final List<Consumer<Intent>> openings = new ArrayList<>();

    AppScreen(Activity activity, HostCalls.Events events) {
        this.activity = activity;
        this.events = events;
    }

    Activity activity() {
        return activity;
    }

    /** Whether the person allows `permission`, such as `Manifest.permission.CAMERA`. */
    boolean allows(String permission) {
        return activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Ask the person for `permissions`, then run `then`, which looks at what they allowed
     * (`allows`). Android shows nothing when it has been told not to ask again.
     */
    void ask(String[] permissions, Runnable then) {
        int request = ++lastRequest;
        permissionsAsked.put(request, then);
        activity.requestPermissions(permissions, request);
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

    /** Hear of each time the app is opened again while it runs. */
    void onOpenedAgain(Consumer<Intent> listener) {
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

    void openedAgain(Intent intent) {
        for (Consumer<Intent> listener : openings) {
            listener.accept(intent);
        }
    }
}

package dev.auwla.plugin;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

/**
 * The Android side of a plugin (`apis/plugins/app.ts`): `Torch extends Plugin` in `android/Torch.java`, for
 * `hostPlugin('torch')`. The page calls the methods marked `@FromPage`.
 *
 * All its methods run one after another on a thread of the plugin's own, so a slow one never makes the page stutter.
 * `isHere()` is the exception: it runs as the app starts.
 */
public abstract class Plugin {

    /** What another app or screen gave back: whether the person went through with it, and with what. */
    public interface Result {
        /** `data` is null when there is none. */
        void give(boolean done, Intent data);
    }

    private PluginRunner runner;

    final void runsIn(PluginRunner runner) {
        this.runner = runner;
    }

    /**
     * Whether this device can do it, for `isHere` in the page. The app waits for it as it starts, so it takes no longer than a
     * few milliseconds, reads no file, and never asks the person for anything. One that throws counts as false.
     */
    public boolean isHere() throws Exception {
        return true;
    }

    /** The page's first listener for `event` has come. */
    public void onListening(String event) throws Exception {}

    /** The page's last listener for `event` has gone. */
    public void onStoppedListening(String event) throws Exception {}

    /** The app was left: let go of what others may want, such as the camera. */
    public void onPause() throws Exception {}

    /** The app was come back to. */
    public void onResume() throws Exception {}

    /** The app was closed. */
    public void onDestroy() throws Exception {}

    /**
     * Your server sent `message` (`sendPush`), and the app is about to show it as a notification. `true`: this plugin showed it in
     * its own way, such as with an alarm that rings. `false`, and any error: the app shows the notification.
     *
     * `message` has what `sendPush` was given: `title`, `body`, `navigate`, `data` …
     *
     * The app may be closed, so this runs in a plugin made for the one message, with no screen and no page: use `context`, not
     * `activity()`. It has five seconds, and starts what takes longer, such as a service.
     */
    public boolean onPush(Context context, JSONObject message) throws Exception {
        return false;
    }

    /** Tell the page's listeners for `event`. From any thread. */
    protected final void emit(String event, Object value) {
        runner().emit(event, value);
    }

    /** The app's screen. */
    protected final Activity activity() {
        return runner().host.activity();
    }

    /** Whether the person allows `permission`, such as `Manifest.permission.CAMERA`. */
    protected final boolean allows(String permission) {
        return runner().host.allows(permission);
    }

    /**
     * Ask the person for `permission`, then run `then`, which looks at what they said (`allows`). Someone who allowed it
     * before is not asked. Naming the permission here puts it in the app; a sensitive one also needs a line in
     * `native.config.ts` (`android.permissions`).
     */
    protected final void ask(String permission, Runnable then) {
        ask(new String[] {permission}, then);
    }

    protected final void ask(String[] permissions, Runnable then) {
        runner().ask(permissions, then);
    }

    /** Open another app or screen, and get what it gives back. `then` gets `false` when the phone has none for it. */
    protected final void startActivity(Intent intent, Result then) {
        runner().startActivity(intent, then);
    }

    /** Run something on the screen's thread, for what Android allows only there, such as a dialog. */
    protected final void onScreenThread(Runnable run) {
        activity().runOnUiThread(run);
    }

    /** Run something on the plugin's own thread, from another: a library that calls back on one of its own. */
    protected final void onPluginThread(Runnable run) {
        runner().later(run::run);
    }

    private PluginRunner runner() {
        if (runner == null) {
            throw new IllegalStateException("There is no screen and no page here. onPush() works with the context it is given, and a constructor does without.");
        }
        return runner;
    }
}

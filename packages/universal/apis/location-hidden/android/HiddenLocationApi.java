package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.os.PowerManager;

import com.lynx.react.bridge.ReadableMap;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Lets the page's `watchPosition` go on while the app is hidden (`apis/location-hidden/page.ts`). `LocationApi` finds the places,
 * as ever. This starts what Android wants beside it, a service that shows the person a notification (`HiddenLocationService`).
 */
final class HiddenLocationApi implements NativeApi {

    /**
     * How long the phone stays awake after a new place, in milliseconds. With its screen off it would sleep again at once, before
     * the page has sent the place to anyone.
     */
    private static final long AWAKE = 10_000;

    private final AppScreen screen;
    private final Activity activity;
    private final PowerManager.WakeLock awake;

    /** The watches that go on, by the page's number for each, with what the person is told. The last is the one shown. */
    private final Map<Integer, String> texts = new LinkedHashMap<>();

    HiddenLocationApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
        this.awake = activity.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "auwla:location");
        // One that is taken twice ends with the later of the two.
        awake.setReferenceCounted(false);

        screen.beforeTelling("location", () -> {
            if (!texts.isEmpty()) {
                awake.acquire(AWAKE);
            }
        });
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap value = call.getMap("value");
        int watch = value.getInt("watch");
        switch (method) {
            case "keep":
                texts.remove(watch);
                texts.put(watch, value.getString("text"));
                showText();
                askToShow();
                answer.give(null);
                break;
            case "end":
                texts.remove(watch);
                showText();
                answer.give(null);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no location-hidden." + method + ".");
        }
    }

    @Override
    public void close() {
        texts.clear();
        showText();
    }

    /** Start the service, change what it shows, or end it with the last watch. Android refuses to start one for an app that is hidden. */
    private void showText() {
        Intent service = new Intent(activity, HiddenLocationService.class);
        if (texts.isEmpty()) {
            activity.stopService(service);
            if (awake.isHeld()) {
                awake.release();
            }
            return;
        }
        String last = "";
        for (String text : texts.values()) {
            last = text;
        }
        activity.startService(service.putExtra(HiddenLocationService.TEXT, last));
    }

    /** It goes on without this permission too, but then the phone shows the text to nobody. */
    private void askToShow() {
        String permission = Manifest.permission.POST_NOTIFICATIONS;
        if (screen.stateOf(permission).equals("prompt")) {
            screen.ask("notification", new String[] {permission}, () -> {
                if (screen.allows(permission) && !texts.isEmpty()) {
                    showText();
                }
            });
        }
    }
}

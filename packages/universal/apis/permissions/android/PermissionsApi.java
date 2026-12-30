package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.lynx.react.bridge.ReadableMap;

/**
 * What the person allows the app: the page's `navigator.permissions` (`apis/permissions/page.ts`), and
 * the page of the phone's settings where they can change it.
 */
final class PermissionsApi implements NativeApi {

    private final AppScreen screen;

    PermissionsApi(AppScreen screen) {
        this.screen = screen;
        // The page asks again after those it follows.
        screen.onAnswered(() -> screen.tell("permissions", null));
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        switch (method) {
            case "state":
                answer.give(stateOf(call.getString("value")));
                break;
            case "settings":
                Activity activity = screen.activity();
                activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", activity.getPackageName(), null)));
                answer.give(null);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no permissions." + method + ".");
        }
    }

    /** `name` is the web's. */
    private String stateOf(String name) {
        switch (name) {
            case "geolocation":
                // The rough place is all that an app must have to be told where the phone is.
                return screen.stateOf(Manifest.permission.ACCESS_COARSE_LOCATION);
            case "notifications":
                return screen.stateOf(Manifest.permission.POST_NOTIFICATIONS);
            default:
                // The clipboard and the app's own files, which Android asks nothing for.
                return "granted";
        }
    }
}

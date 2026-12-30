package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.util.Log;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

import java.io.IOException;
import java.security.GeneralSecurityException;

/**
 * The page's `window.pushManager` (`apis/push/page.ts`): this phone's subscription to the news of the app's server. What arrives is
 * `PushReceiver`'s, which Android starts for it when the app is closed.
 */
final class PushApi implements NativeApi {

    private static final String TAG = "Auwla";

    private final AppScreen screen;
    private final Activity activity;

    PushApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        switch (method) {
            case "permission":
                answer.give(screen.stateOf(Manifest.permission.POST_NOTIFICATIONS));
                break;
            case "get":
                get(call.getString("value"), answer);
                break;
            case "subscribe":
                subscribe(call.getMap("value"), answer);
                break;
            case "unsubscribe":
                unsubscribe(call.getString("value"), answer);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no pushManager." + method + ".");
        }
    }

    private void get(String origin, Answer answer) {
        PushSubscription kept = PushSubscription.kept(activity);
        // The server may have moved since.
        answer.give(kept == null ? null : told(keep(kept, origin)));
    }

    private void subscribe(ReadableMap wanted, Answer answer) {
        String serverKey = wanted.getString("key");
        String origin = wanted.getString("origin");
        PushSubscription kept = PushSubscription.kept(activity);
        if (kept != null && !kept.serverKey.equals(serverKey)) {
            answer.refuse("InvalidStateError", "this phone is subscribed with another applicationServerKey. Fix: "
                    + "(await pushManager.getSubscription())?.unsubscribe() first.");
            return;
        }

        String permission = Manifest.permission.POST_NOTIFICATIONS;
        Runnable then = () -> {
            if (!screen.allows(permission)) {
                answer.refuse("NotAllowedError", "the person has not allowed notifications.");
            } else if (kept != null) {
                answer.give(told(keep(kept, origin)));
            } else {
                register(serverKey, origin, answer);
            }
        };
        if (screen.stateOf(permission).equals("prompt")) {
            screen.ask("notification", new String[] {permission}, then);
        } else {
            then.run();
        }
    }

    private void register(String serverKey, String origin, Answer answer) {
        try {
            activity.getPackageManager().getPackageInfo(GooglePush.PACKAGE, 0);
        } catch (PackageManager.NameNotFoundException none) {
            answer.refuse("NotSupportedError", "this phone has no Google Play services, which bring an app its messages.");
            return;
        }

        PushSubscription made;
        try {
            made = PushSubscription.make(serverKey, origin);
        } catch (GeneralSecurityException error) {
            answer.refuse("AbortError", "this phone made no keys: " + error.getMessage());
            return;
        }
        GooglePush.subscribe(activity, made.id, serverKey, (token, error) -> {
            if (token == null) {
                answer.refuse("AbortError", "Google gave this phone no address for messages (" + error + "). Is it connected to the internet?");
                return;
            }
            PushSubscription done = made.with(token);
            try {
                PushSubscription.keep(activity, done);
                answer.give(told(done));
            } catch (IOException full) {
                answer.refuse("AbortError", "the subscription could not be kept: " + full.getMessage());
            }
        });
    }

    private void unsubscribe(String endpoint, Answer answer) {
        PushSubscription kept = PushSubscription.kept(activity);
        boolean isThis = kept != null && kept.endpoint().equals(endpoint);
        if (isThis) {
            PushSubscription.forget(activity);
            GooglePush.unsubscribe(activity, kept);
        }
        answer.give(isThis);
    }

    private PushSubscription keep(PushSubscription kept, String origin) {
        if (origin.equals(kept.origin)) {
            return kept;
        }
        PushSubscription moved = kept.at(origin);
        try {
            PushSubscription.keep(activity, moved);
        } catch (IOException full) {
            Log.w(TAG, "The app's address could not be kept for its messages.", full);
        }
        return moved;
    }

    private static JavaOnlyMap told(PushSubscription subscription) {
        JavaOnlyMap told = new JavaOnlyMap();
        told.putString("endpoint", subscription.endpoint());
        told.putString("applicationServerKey", subscription.serverKey);
        told.putString("p256dh", subscription.publicKey);
        told.putString("auth", subscription.secret);
        return told;
    }
}

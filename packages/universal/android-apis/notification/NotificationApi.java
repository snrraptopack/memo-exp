package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

/**
 * Notifications the app itself shows: the page's `new Notification(…)` (`lynx/apis/notification.ts`).
 * Pressing one opens the app, and tells the page which it was.
 */
final class NotificationApi implements NativeApi {

    /** Android sorts an app's notifications into kinds, which the person can turn off one by one. */
    private static final String CHANNEL = "notifications";
    private static final String QUIET_CHANNEL = "quiet-notifications";

    /** What the press of a notification brings with it: the page's name for that notification. */
    private static final String PRESSED = "dev.auwla.notification";

    /** Whether the person was asked before, which Android does not say. */
    private static final String ASKED = "notifications-asked";

    private final AppScreen screen;
    private final Activity activity;
    private final NotificationManager phone;
    private final SharedPreferences asked;

    NotificationApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
        this.phone = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
        this.asked = activity.getSharedPreferences("auwla", Context.MODE_PRIVATE);

        screen.onOpenedAgain((intent) -> {
            String key = intent.getStringExtra(PRESSED);
            if (key != null) {
                JavaOnlyMap event = new JavaOnlyMap();
                event.putString("key", key);
                screen.tell("notification", event);
            }
        });
    }

    /** The page's `Notification.permission`, as the app opens. */
    @Override
    public Object state() {
        return permission();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        switch (method) {
            case "ask":
                ask(answer);
                break;
            case "show":
                show(call.getMap("value"));
                answer.give(null);
                break;
            case "close":
                phone.cancel(call.getString("value"), 0);
                answer.give(null);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no notification." + method + ".");
        }
    }

    /** As the web says it: `granted`, `denied`, or `default` when the person can still be asked. */
    private String permission() {
        if (phone.areNotificationsEnabled()) {
            return "granted";
        }
        boolean canAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && (!asked.getBoolean(ASKED, false)
                || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
        return canAsk ? "default" : "denied";
    }

    /** Before Android 13 an app may show them until the person says no, so there is nothing to ask. */
    private void ask(Answer answer) {
        if (!permission().equals("default")) {
            answer.give(permission());
            return;
        }
        screen.ask(new String[] {Manifest.permission.POST_NOTIFICATIONS}, () -> {
            asked.edit().putBoolean(ASKED, true).apply();
            answer.give(permission());
        });
    }

    private void show(ReadableMap value) {
        String key = value.getString("key");
        boolean silent = value.getBoolean("silent");
        String channel = silent ? QUIET_CHANNEL : CHANNEL;
        // Making one again changes nothing the person has set for it.
        phone.createNotificationChannel(new NotificationChannel(channel,
                silent ? "Quiet notifications" : "Notifications",
                silent ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_HIGH));

        // Back to the screen as it is, not a new one over it.
        Intent open = new Intent(activity, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(PRESSED, key);
        PendingIntent press = PendingIntent.getActivity(activity, key.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        String body = value.getString("body");
        phone.notify(key, 0, new Notification.Builder(activity, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(value.getString("title"))
                .setContentText(body)
                // The whole text when the person opens it out, not only its first line.
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(press)
                .setAutoCancel(true)
                .build());
    }
}

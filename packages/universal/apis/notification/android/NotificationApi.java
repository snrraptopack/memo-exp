package dev.auwla.host;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

/**
 * Notifications the app itself shows: the page's `new Notification(…)` (`apis/notification/page.ts`).
 * Pressing one opens the app, and tells the page which it was.
 */
final class NotificationApi implements NativeApi {

    /** Android sorts an app's notifications into kinds, which the person can turn off one by one. */
    private static final String CHANNEL = "notifications";
    private static final String QUIET_CHANNEL = "quiet-notifications";

    /** What the press of a notification brings with it: the page's name for that notification. */
    private static final String PRESSED = "dev.auwla.notification";

    private final AppScreen screen;
    private final Activity activity;
    private final NotificationManager phone;

    NotificationApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
        this.phone = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);

        screen.onOpenedAgain((intent) -> {
            String key = intent.getStringExtra(PRESSED);
            if (key == null) {
                return false;
            }
            // The page may keep the app where it is, so it goes there by itself.
            JavaOnlyMap event = new JavaOnlyMap();
            event.putString("key", key);
            event.putString("path", intent.getStringExtra(AppScreen.OPEN_AT));
            screen.tell("notification", event);
            return true;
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
            case "permission":
                answer.give(permission());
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
        String state = screen.stateOf(Manifest.permission.POST_NOTIFICATIONS);
        return state.equals("prompt") ? "default" : state;
    }

    /** Before Android 13 an app may show them until the person says no, so there is nothing to ask. */
    private void ask(Answer answer) {
        if (!permission().equals("default")) {
            answer.give(permission());
            return;
        }
        screen.ask("notification", new String[] {Manifest.permission.POST_NOTIFICATIONS}, () -> answer.give(permission()));
    }

    private void show(ReadableMap value) {
        String key = value.getString("key");
        boolean silent = value.getBoolean("silent");
        String channel = silent ? QUIET_CHANNEL : CHANNEL;
        // Making one again changes nothing the person has set for it.
        phone.createNotificationChannel(new NotificationChannel(channel,
                silent ? "Quiet notifications" : "Notifications",
                silent ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_HIGH));

        Intent open = AppScreen.opening(activity, value.getString("path")).putExtra(PRESSED, key);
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

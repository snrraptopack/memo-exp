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

import java.util.Collections;
import java.util.List;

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
        show(activity, new Shown(key, value.getString("title"), value.getString("body"),
                value.getBoolean("silent"), value.getBoolean("renotify"), System.currentTimeMillis(),
                AppScreen.opening(activity, value.getString("path")).putExtra(PRESSED, key), Collections.emptyList()));
    }

    /** What to show: the page's own, or one from the app's server (`PushReceiver`). */
    static final class Shown {

        /** A button beside it. */
        static final class Button {
            final String title;
            final Intent opens;

            Button(String title, Intent opens) {
                this.title = title;
                this.opens = opens;
            }
        }

        /** One with the same takes the place of the last. */
        final String key;
        final String title;
        final String body;
        final boolean silent;
        /** Whether taking the place of another makes a sound again. */
        final boolean renotify;
        /** When it happened, in milliseconds. */
        final long time;
        final Intent opens;
        final List<Button> buttons;

        Shown(String key, String title, String body, boolean silent, boolean renotify, long time, Intent opens, List<Button> buttons) {
            this.key = key;
            this.title = title;
            this.body = body;
            this.silent = silent;
            this.renotify = renotify;
            this.time = time;
            this.opens = opens;
            this.buttons = buttons;
        }
    }

    /** Show it. That needs none of the app to run. */
    static void show(Context context, Shown shown) {
        NotificationManager phone = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        String channel = shown.silent ? QUIET_CHANNEL : CHANNEL;
        // Making one again changes nothing the person has set for it.
        phone.createNotificationChannel(new NotificationChannel(channel,
                shown.silent ? "Quiet notifications" : "Notifications",
                shown.silent ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_HIGH));

        Notification.Builder notification = new Notification.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(shown.title)
                .setContentText(shown.body)
                // The whole text when the person opens it out, not only its first line.
                .setStyle(new Notification.BigTextStyle().bigText(shown.body))
                .setWhen(shown.time)
                .setShowWhen(true)
                .setOnlyAlertOnce(!shown.renotify)
                .setContentIntent(press(context, shown.key, shown.opens))
                .setAutoCancel(true);
        for (int index = 0; index < shown.buttons.size(); index++) {
            Shown.Button button = shown.buttons.get(index);
            PendingIntent press = press(context, shown.key + " " + index, button.opens.putExtra(AppScreen.TAKES_AWAY, shown.key));
            notification.addAction(new Notification.Action.Builder(null, button.title, press).build());
        }
        phone.notify(shown.key, 0, notification.build());
    }

    /**
     * `name` keeps it apart from that of any other notification, or button. Android takes two for the same when their actions
     * are, so the name is in the action. A number made of the name could be that of another name too.
     */
    private static PendingIntent press(Context context, String name, Intent opens) {
        return PendingIntent.getActivity(context, 0, opens.setAction(PRESSED + " " + name), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}

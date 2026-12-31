package dev.auwla.host;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Takes what the app's server sends to this phone, and shows it. Android starts it for each message, also when the app is closed, and
 * none of the page runs: a message says by itself what to show and where a press leads (the web's declarative push message):
 *
 *     { "web_push": 8030, "notification": { "title": "Ama needs you", "body": "Open her alert", "navigate": "/alert/7" } }
 *
 * https://www.w3.org/TR/push-api/#declarative-push-message
 */
public final class PushReceiver extends BroadcastReceiver {

    private static final String TAG = "Auwla";

    private static final String MESSAGE = "com.google.android.c2dm.intent.RECEIVE";
    private static final String OTHER_TOKEN = "com.google.android.c2dm.intent.REGISTRATION";

    /** The number that such a message carries, after the web's push (RFC 8030). */
    private static final int DECLARATIVE = 8030;

    /** How many buttons Android shows with a notification. */
    private static final int MOST_ACTIONS = 3;

    @Override
    public void onReceive(Context context, Intent intent) {
        Bundle extras = intent.getExtras();
        if (extras == null || intent.getAction() == null) {
            return;
        }
        if (isOrderedBroadcast()) {
            setResultCode(Activity.RESULT_OK);
        }
        // To open a message reads a file and takes some time, which is not the screen's to wait for.
        PendingResult work = goAsync();
        new Thread(() -> {
            try {
                if (intent.getAction().equals(MESSAGE)) {
                    receive(context, extras);
                } else if (intent.getAction().equals(OTHER_TOKEN)) {
                    renew(context, extras.getString("registration_id", ""));
                }
            } catch (Exception error) {
                Log.w(TAG, "A push message was not shown.", error);
            }
            new Handler(Looper.getMainLooper()).post(() -> {
                if (extras.containsKey(GooglePush.MESSAGE_ID)) {
                    GooglePush.seen(context, extras, work::finish);
                } else {
                    work.finish();
                }
            });
        }, "auwla-push").start();
    }

    /** Google gave the app another token: `0:<id>:<token>`. The page tells the server as it next starts (`getSubscription`). */
    private static void renew(Context context, String registration) throws IOException {
        String[] parts = registration.split(":", 3);
        PushSubscription kept = PushSubscription.kept(context);
        // At the end of a subscription, the app's name comes in place of a token.
        if (kept != null && parts.length == 3 && parts[1].equals(kept.id) && !parts[2].equals(context.getPackageName())) {
            PushSubscription.keep(context, kept.with(parts[2]));
        }
    }

    private static void receive(Context context, Bundle message) throws Exception {
        PushSubscription kept = PushSubscription.kept(context);
        byte[] body = message.getByteArray("rawData");
        // A plugin's own library may receive too, and what an ended subscription still gets is not for this one.
        if (kept == null || body == null || !(GooglePush.WEB + kept.id).equals(message.getString(GooglePush.WHOSE))) {
            return;
        }
        show(context, new String(kept.open(body), StandardCharsets.UTF_8), kept.origin, message.getString(GooglePush.MESSAGE_ID, ""));
    }

    private static void show(Context context, String text, String origin, String messageId) {
        JSONObject told = null;
        try {
            JSONObject message = new JSONObject(text);
            told = message.optInt("web_push") == DECLARATIVE ? message.optJSONObject("notification") : null;
        } catch (JSONException none) {
            // Said below.
        }
        String title = told == null ? "" : told.optString("title");
        if (title.isEmpty() || !told.has("navigate")) {
            Log.w(TAG, "A push message has nothing to show. It takes { \"web_push\": 8030, \"notification\": { \"title\": …, \"navigate\": … } }, "
                    + "which sendPush() of @auwla/server/push writes.");
            return;
        }

        // A plugin of the app's may show it in its own way, such as with an alarm that rings.
        if (PushPlugins.took(context, told)) {
            return;
        }

        String tag = told.optString("tag");
        List<NotificationApi.Shown.Button> buttons = new ArrayList<>();
        JSONArray actions = told.optJSONArray("actions");
        for (int index = 0; actions != null && index < Math.min(actions.length(), MOST_ACTIONS); index++) {
            JSONObject action = actions.optJSONObject(index);
            if (action != null) {
                buttons.add(new NotificationApi.Shown.Button(action.optString("title"), opening(context, action.optString("navigate"), origin)));
            }
        }
        NotificationApi.show(context, new NotificationApi.Shown(
                // The same message brought twice is still one.
                tag.isEmpty() ? "push:" + messageId : tag,
                title, told.optString("body"), told.optBoolean("silent"), told.optBoolean("renotify"),
                told.optLong("timestamp", System.currentTimeMillis()),
                opening(context, told.optString("navigate"), origin), buttons));
    }

    /** What a press on `address` opens: one of the app's pages, or a page elsewhere in the phone's browser. */
    private static Intent opening(Context context, String address, String origin) {
        if (!origin.isEmpty() && (address.equals(origin) || address.startsWith(origin + "/"))) {
            String path = address.substring(origin.length());
            return AppScreen.opening(context, path.isEmpty() ? "/" : path);
        }
        String scheme = Uri.parse(address).getScheme();
        if (scheme == null) {
            return AppScreen.opening(context, address.isEmpty() || address.startsWith("/") ? address : "/" + address);
        }
        return scheme.equals("https") || scheme.equals("http")
                ? new Intent(Intent.ACTION_VIEW, Uri.parse(address)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                : AppScreen.opening(context, "");
    }
}

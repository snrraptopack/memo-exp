package dev.auwla.host;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;

/**
 * Google Play services, the part of an Android phone that keeps a connection to Google and receives for every app. An app asks it
 * for a token with the public key of its server, as Chrome does for a site. Then Google takes the web's messages for that token from
 * whoever has the private key. So there is no project to make with Firebase, and its library is not in the app.
 *
 * Used on the screen's thread, where the answers come too.
 */
final class GooglePush {

    static final String PACKAGE = "com.google.android.gms";

    /** What a message brings with it, beside its text: whose it is, and Google's name for it. */
    static final String WHOSE = "subtype";
    static final String MESSAGE_ID = "google.message_id";
    private static final String PRODUCT_ID = "google.product_id";

    /** Before the app's own name for a subscription, which says that it is of the web's kind. */
    static final String WEB = "wp:";

    private static final String SERVICE = "com.google.android.c2dm.intent.REGISTER";

    /** What the service is asked: for a token or its end, and that a message was seen to. */
    private static final int ASK = 1;
    private static final int SEEN = 2;

    /** For how long to wait for it, in milliseconds. It may have to ask Google first. */
    private static final long ASKING = 20_000;
    private static final long TELLING = 3_000;

    /** What comes of asking for a token: that, or null and why there is none. */
    interface Asked {
        void give(String token, String error);
    }

    private interface Told {
        /** Null when the service could not be asked, or said nothing. */
        void give(Bundle answer);
    }

    private GooglePush() {}

    /** Get the token of the subscription called `id`, which the server with `serverKey` sends to. */
    static void subscribe(Context context, String id, String serverKey, Asked then) {
        send(context, ASK, false, about(id, serverKey), ASKING, (answer) -> {
            Bundle data = answer == null ? null : answer.getBundle("data");
            // `0:<id>:<token>`, and a token has a `:` too.
            String[] parts = data == null ? new String[0] : data.getString("registration_id", "").split(":", 3);
            if (parts.length == 3) {
                then.give(parts[2], null);
            } else {
                String error = data == null ? null : data.getString("error");
                then.give(null, error == null ? "Google Play services did not answer" : error);
            }
        });
    }

    /** End it. Nobody waits for that: with the keys gone, a message that still arrives cannot be read. */
    static void unsubscribe(Context context, PushSubscription subscription) {
        Bundle about = about(subscription.id, subscription.serverKey);
        about.putString("delete", "1");
        send(context, ASK, false, about, ASKING, (answer) -> {});
    }

    /** Say that the message with these extras was seen to, so that the phone need not stay awake for it. `then` runs either way. */
    static void seen(Context context, Bundle message, Runnable then) {
        Bundle about = new Bundle();
        about.putString(MESSAGE_ID, message.getString(MESSAGE_ID));
        if (message.containsKey(PRODUCT_ID)) {
            about.putInt(PRODUCT_ID, message.getInt(PRODUCT_ID));
        }
        about.putBoolean("supports_message_handled", true);
        send(context, SEEN, true, about, TELLING, (answer) -> then.run());
    }

    private static Bundle about(String id, String serverKey) {
        Bundle about = new Bundle();
        about.putString("scope", "GCM");
        // Who may send, under the names that older and newer ones of the service look for.
        about.putString("sender", serverKey);
        about.putString("subscription", serverKey);
        about.putString("X-subscription", serverKey);
        about.putString(WHOSE, WEB + id);
        about.putString("X-" + WHOSE, WEB + id);
        about.putString("kid", "0:" + id);
        return about;
    }

    private static void send(Context from, int what, boolean oneWay, Bundle data, long time, Told then) {
        // What receives a message may not connect to a service itself, but the app may.
        Context context = from.getApplicationContext();
        Handler main = new Handler(Looper.getMainLooper());

        final class Connection implements ServiceConnection {
            private boolean isDone = false;

            void done(Bundle answer) {
                if (!isDone) {
                    isDone = true;
                    main.removeCallbacksAndMessages(null);
                    context.unbindService(this);
                    then.give(answer);
                }
            }

            @Override
            public void onServiceConnected(ComponentName name, IBinder service) {
                Bundle call = new Bundle();
                call.putBoolean("oneWay", oneWay);
                call.putString("pkg", context.getPackageName());
                call.putBundle("data", data);
                Message message = Message.obtain(null, what, 1, 0);
                message.setData(call);
                message.replyTo = new Messenger(new Handler(Looper.getMainLooper(), (answer) -> {
                    done(answer.getData());
                    return true;
                }));
                try {
                    new Messenger(service).send(message);
                } catch (RemoteException gone) {
                    done(null);
                }
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                done(null);
            }

            @Override
            public void onBindingDied(ComponentName name) {
                done(null);
            }

            @Override
            public void onNullBinding(ComponentName name) {
                done(null);
            }
        }

        Connection connection = new Connection();
        boolean isThere;
        try {
            isThere = context.bindService(new Intent(SERVICE).setPackage(PACKAGE), connection, Context.BIND_AUTO_CREATE);
        } catch (SecurityException refused) {
            isThere = false;
        }
        // Even one that is not there has to be let go.
        if (isThere) {
            main.postDelayed(() -> connection.done(null), time);
        } else {
            main.post(() -> connection.done(null));
        }
    }
}

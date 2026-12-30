package dev.auwla.host;

import android.app.Activity;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.Network;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;

/**
 * How things are with the phone, for the page: whether it has a network, whether the app is in
 * front, whether the person prefers a dark look or turned animations off, and the languages they
 * read (`lynx/window/device.ts`).
 */
final class Device {

    /** Told each time something in it changes, on the screen's own thread. */
    interface Listener {
        void onChange();
    }

    private final Activity activity;
    private final Listener listener;
    private final ConnectivityManager connections;

    private boolean online;
    private boolean visible = true;
    private boolean dark;

    /** The phone's network coming and going. Android calls it on a thread of its own. */
    private final ConnectivityManager.NetworkCallback network = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network available) {
            activity.runOnUiThread(() -> setOnline(true));
        }

        @Override
        public void onLost(Network lost) {
            activity.runOnUiThread(() -> setOnline(false));
        }
    };

    Device(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        this.connections = activity.getSystemService(ConnectivityManager.class);
        this.online = connections.getActiveNetwork() != null;
        this.dark = isDark(activity.getResources().getConfiguration());
        // The network the phone uses at the time: moving from Wi-Fi to mobile data loses none.
        connections.registerDefaultNetworkCallback(network);
    }

    /** Stop following: the screen is going. */
    void close() {
        connections.unregisterNetworkCallback(network);
    }

    boolean isDark() {
        return dark;
    }

    /** The app came to the front, or went behind another or off the screen. */
    void setVisible(boolean visible) {
        if (visible != this.visible) {
            this.visible = visible;
            listener.onChange();
        }
    }

    /** The phone's settings have changed, the look among them. */
    void onConfiguration(Configuration configuration) {
        if (isDark(configuration) != dark) {
            dark = !dark;
            listener.onChange();
        }
    }

    private void setOnline(boolean online) {
        if (online != this.online) {
            this.online = online;
            listener.onChange();
        }
    }

    private static boolean isDark(Configuration configuration) {
        return (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * Whether the person turned animations off for their whole phone. They do that in the phone's
     * settings, and the page hears of it as they come back (`setVisible`).
     */
    private boolean hasNoMotion() {
        return Settings.Global.getFloat(activity.getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1) == 0;
    }

    /** All of it as the page takes it (`DeviceState`). */
    JSONObject state() throws JSONException {
        // A change of language starts the screen anew, so these stay right while it is open.
        String languages = activity.getResources().getConfiguration().getLocales().toLanguageTags();
        return new JSONObject()
                .put("online", online)
                .put("visible", visible)
                .put("dark", dark)
                .put("reducedMotion", hasNoMotion())
                .put("languages", new JSONArray(Arrays.asList(languages.split(","))));
    }
}

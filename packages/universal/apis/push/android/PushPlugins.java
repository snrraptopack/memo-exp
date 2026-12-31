package dev.auwla.host;

import android.content.Context;

import org.json.JSONObject;

/**
 * The app's plugins that may take a push message in place of its notification (`Plugin.onPush`). `auwla android` writes this file
 * anew for an app that has some (`src/android/android-plugins.ts`); here it has none.
 */
final class PushPlugins {

    private PushPlugins() {}

    static boolean took(Context context, JSONObject message) {
        return false;
    }
}

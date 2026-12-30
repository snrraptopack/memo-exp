package dev.auwla.host;

import android.app.Activity;
import android.view.WindowManager;

import com.lynx.react.bridge.ReadableMap;

/** Keeps the screen on while the app is in front: the page's `navigator.wakeLock` (`apis/wakelock/page.ts`). */
final class WakelockApi implements NativeApi {

    private final Activity activity;

    WakelockApi(AppScreen screen) {
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        if (call.getBoolean("value")) {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        answer.give(null);
    }
}

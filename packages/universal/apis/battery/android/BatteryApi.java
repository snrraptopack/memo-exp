package dev.auwla.host;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;

import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

/** How full the phone is, and whether it charges: the page's `navigator.getBattery` (`apis/battery/page.ts`). */
final class BatteryApi implements NativeApi {

    private final AppScreen screen;
    private final Activity activity;

    /** Hears of each change once the page has asked. Null before. */
    private BroadcastReceiver following;

    BatteryApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        close();
        following = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent change) {
                screen.tell("battery", stateIn(change));
            }
        };
        // Android gives the last news of it at once.
        answer.give(stateIn(activity.registerReceiver(following, new IntentFilter(Intent.ACTION_BATTERY_CHANGED))));
    }

    @Override
    public void close() {
        if (following != null) {
            activity.unregisterReceiver(following);
            following = null;
        }
    }

    private JavaOnlyMap stateIn(Intent news) {
        int level = news.getIntExtra(BatteryManager.EXTRA_LEVEL, 1);
        int full = news.getIntExtra(BatteryManager.EXTRA_SCALE, 1);
        int status = news.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN);
        // Some phones go on saying that they charge for a moment after they were unplugged.
        boolean charging = news.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
                && (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
        long left = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? activity.getSystemService(BatteryManager.class).computeChargeTimeRemaining()
                : -1;

        JavaOnlyMap state = new JavaOnlyMap();
        state.putDouble("level", (double) level / full);
        state.putBoolean("charging", charging);
        state.putDouble("untilFull", charging && level == full ? 0 : left < 0 ? -1 : left / 1000.0);
        return state;
    }
}

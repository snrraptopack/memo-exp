package dev.auwla.host;

import android.app.Activity;
import android.os.VibrationEffect;
import android.os.Vibrator;

import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;

/** A buzz, or a pattern of them: the page's `navigator.vibrate` (`lynx/apis/vibrate.ts`). */
final class VibrateApi implements NativeApi {

    /** Play a pattern once, and not again from one of its steps. */
    private static final int ONCE = -1;

    private final Vibrator vibrator;

    VibrateApi(Activity activity) {
        this.vibrator = activity.getSystemService(Vibrator.class);
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        // The page's pattern starts with a buzz, and Android's with a pause: one of no time.
        ReadableArray times = call.getArray("value");
        long[] pattern = new long[times.size() + 1];
        long total = 0;
        for (int index = 0; index < times.size(); index++) {
            pattern[index + 1] = times.getInt(index);
            total += pattern[index + 1];
        }

        // Android refuses a pattern with no time in it, which on the web stops the one playing.
        if (total == 0) {
            vibrator.cancel();
        } else {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, ONCE));
        }
        answer.give(null);
    }
}

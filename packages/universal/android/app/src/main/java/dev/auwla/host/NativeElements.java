package dev.auwla.host;

import com.lynx.tasm.behavior.Behavior;

import java.util.ArrayList;
import java.util.List;

/**
 * The elements this app uses beside the ones every app has. `auwla android` writes this file anew
 * for each app (`src/android/android.ts`); here there are none.
 */
final class NativeElements {

    private NativeElements() {}

    static List<Behavior> all() {
        return new ArrayList<>();
    }
}

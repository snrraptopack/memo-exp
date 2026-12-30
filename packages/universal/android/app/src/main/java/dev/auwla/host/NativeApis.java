package dev.auwla.host;

import java.util.HashMap;
import java.util.Map;

/**
 * The native APIs this app has, by the name the page calls each by. `auwla android` writes this
 * file anew for each app, with the ones it uses (`src/android/android.ts`); here it has none.
 */
final class NativeApis {

    private NativeApis() {}

    static Map<String, NativeApi> of(AppScreen screen) {
        return new HashMap<>();
    }
}

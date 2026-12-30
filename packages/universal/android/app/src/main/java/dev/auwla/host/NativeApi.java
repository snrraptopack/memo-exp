package dev.auwla.host;

import com.lynx.react.bridge.ReadableMap;

/**
 * Something the phone can do for the page, such as share a text (`src/build/native-apis.ts` lists them).
 * An app has only the ones it uses: the build copies each one's class beside this file, and names
 * it in `NativeApis`, which makes it with the app's `AppScreen`.
 */
interface NativeApi {

    /**
     * Do `method`. `call` holds what the page gave it under `value`. Called on the screen's own
     * thread. Either way, `answer` must be answered once: now, or later.
     */
    void call(String method, ReadableMap call, Answer answer);

    /** What the page must know of this as it starts, before it can ask. Null for nothing. */
    default Object state() {
        return null;
    }

    /** The app was left, or come back to. The second is said as it opens, too. */
    default void onPause() {}

    default void onResume() {}

    /** The page has gone: stop what is still going on. */
    default void close() {}

    /** The answer to one call. */
    interface Answer {

        /** It is done, with a value: a text, a number, a boolean, a map or an array of them, or null. */
        void give(Object value);

        /** It could not be done. `name` is the error a browser would give: `NotAllowedError`. */
        void refuse(String name, String message);
    }
}

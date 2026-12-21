package dev.auwla.host;

import com.lynx.react.bridge.ReadableMap;

/**
 * Something the phone can do for the page, such as share a text (`src/native-apis.ts` lists them).
 * An app has only the ones it uses: the build copies each one's class beside this file, and names
 * it in `NativeApis`.
 */
interface NativeApi {

    /**
     * Do `method`. `call` holds what the page gave it under `value`. Called on the screen's own
     * thread. Either way, `answer` must be answered once: now, or later.
     */
    void call(String method, ReadableMap call, Answer answer);

    /** The answer to one call. */
    interface Answer {

        /** It is done, with a value: a text, a number, a boolean, or null for none. */
        void give(Object value);

        /** It could not be done. `name` is the error a browser would give: `NotAllowedError`. */
        void refuse(String name, String message);
    }
}

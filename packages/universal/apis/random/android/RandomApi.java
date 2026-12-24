package dev.auwla.host;

import com.lynx.react.bridge.ReadableMap;

import org.json.JSONArray;

import java.security.SecureRandom;

/**
 * Random numbers nobody can guess: the page's `crypto` (`apis/random/page.ts`). It gets 32 bytes from
 * the phone as it starts, and makes the rest from them itself.
 */
final class RandomApi implements NativeApi {

    private static final int SEED_BYTES = 32;

    RandomApi(AppScreen screen) {}

    @Override
    public Object state() {
        byte[] seed = new byte[SEED_BYTES];
        new SecureRandom().nextBytes(seed);
        JSONArray numbers = new JSONArray();
        for (byte value : seed) {
            numbers.put(value & 0xff);
        }
        return numbers;
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        answer.refuse("NotSupportedError", "there is no random." + method + ".");
    }
}

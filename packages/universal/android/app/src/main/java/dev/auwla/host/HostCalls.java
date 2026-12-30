package dev.auwla.host;

import android.app.Activity;
import android.util.Log;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableMap;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Map;
import java.util.Set;

/**
 * The page's calls to the phone's own features, and their answers (`lynx/host/host-calls.ts`).
 * Each call has a number, which its answer carries back to the page as a global event.
 */
final class HostCalls {

    private static final String TAG = "Auwla";

    /** The event an answer goes to the page as. */
    private static final String ANSWER = "host-answer";

    /** Sends an event to the page. */
    interface Events {
        void send(String name, JavaOnlyArray arguments);
    }

    private final Activity activity;
    private final Events events;
    private final Map<String, NativeApi> apis;

    HostCalls(AppScreen screen, Events events) {
        this.activity = screen.activity();
        this.events = events;
        this.apis = NativeApis.of(screen);
    }

    /** The names of the APIs this app has, for the page's start data. */
    Set<String> names() {
        return apis.keySet();
    }

    /** What each has to say as the page starts, by its name. */
    JSONObject states() throws JSONException {
        JSONObject states = new JSONObject();
        for (Map.Entry<String, NativeApi> api : apis.entrySet()) {
            states.put(api.getKey(), api.getValue().state());
        }
        return states;
    }

    /** The app was left. */
    void pause() {
        for (NativeApi api : apis.values()) {
            api.onPause();
        }
    }

    /** The app is in front, at its start or again. */
    void resume() {
        for (NativeApi api : apis.values()) {
            api.onResume();
        }
    }

    /** The page has gone. */
    void close() {
        for (NativeApi api : apis.values()) {
            api.close();
        }
    }

    /** Make a call: `{ id, api, method, value }`. */
    void call(ReadableMap call) {
        int id = call.getInt("id");
        String name = call.getString("api");
        String method = call.getString("method");
        NativeApi.Answer answer = new PageAnswer(id);

        NativeApi api = apis.get(name);
        if (api == null) {
            answer.refuse("NotSupportedError", "this app has no " + name + ".");
            return;
        }

        // Most of what the phone offers wants the screen's thread. The page calls from another.
        activity.runOnUiThread(() -> {
            try {
                api.call(method, call, answer);
            } catch (RuntimeException error) {
                Log.e(TAG, name + "." + method + " failed", error);
                answer.refuse("NotAllowedError", String.valueOf(error.getMessage()));
            }
        });
    }

    /** The answer to the call with this number. */
    private final class PageAnswer implements NativeApi.Answer {

        private final int id;

        PageAnswer(int id) {
            this.id = id;
        }

        @Override
        public void give(Object value) {
            JavaOnlyMap answer = new JavaOnlyMap();
            answer.putInt("id", id);
            answer.put("value", value);
            send(answer);
        }

        @Override
        public void refuse(String name, String message) {
            JavaOnlyMap error = new JavaOnlyMap();
            error.putString("name", name);
            error.putString("message", message);

            JavaOnlyMap answer = new JavaOnlyMap();
            answer.putInt("id", id);
            answer.putMap("error", error);
            send(answer);
        }

        private void send(JavaOnlyMap answer) {
            JavaOnlyArray arguments = new JavaOnlyArray();
            arguments.pushMap(answer);
            events.send(ANSWER, arguments);
        }
    }
}

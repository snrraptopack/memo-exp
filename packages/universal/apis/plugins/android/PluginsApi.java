package dev.auwla.host;

import android.app.Activity;
import android.content.Intent;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;

import dev.auwla.plugin.Plugin;
import dev.auwla.plugin.PluginHost;
import dev.auwla.plugin.PluginRunner;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** The app's plugins (`apis/plugins/app.ts`). `AppPlugins`, which the build writes, says which it has. */
final class PluginsApi implements NativeApi, PluginHost {

    private final AppScreen screen;
    /** Those this device can do. */
    private final Map<String, PluginRunner> plugins = new HashMap<>();
    private final JSONObject here = new JSONObject();

    PluginsApi(AppScreen screen) {
        this.screen = screen;
        for (Map.Entry<String, Plugin> entry : AppPlugins.all().entrySet()) {
            String name = entry.getKey();
            PluginRunner plugin = new PluginRunner(name, entry.getValue(), this);
            boolean isHere = plugin.isHere();
            if (isHere) {
                plugins.put(name, plugin);
            }
            try {
                here.put(name, isHere);
            } catch (JSONException error) {
                // `put` refuses only a null name.
                throw new IllegalStateException(error);
            }
        }
    }

    @Override
    public Object state() {
        return here;
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        ReadableMap value = call.getMap("value");
        String name = value.getString("plugin");
        PluginRunner plugin = plugins.get(name);
        if (plugin == null) {
            answer.refuse("NotSupportedError", "the plugin " + name + " is not on this device.");
            return;
        }

        switch (method) {
            case "listen":
                plugin.listen(value.getString("event"));
                answer.give(null);
                break;
            case "unlisten":
                plugin.unlisten(value.getString("event"));
                answer.give(null);
                break;
            case "call":
                ReadableArray arguments = value.getArray("args");
                plugin.call(value.getString("method"), arguments.toArrayList(), new dev.auwla.plugin.Answer() {
                    @Override
                    public void ok(Object given) {
                        answer.give(forPage(given));
                    }

                    @Override
                    public void fail(String error, String message) {
                        answer.refuse(error, message);
                    }
                });
                break;
            default:
                answer.refuse("NotSupportedError", "plugins have no " + method + ".");
        }
    }

    @Override
    public void onPause() {
        for (PluginRunner plugin : plugins.values()) {
            plugin.pause();
        }
    }

    @Override
    public void onResume() {
        for (PluginRunner plugin : plugins.values()) {
            plugin.resume();
        }
    }

    @Override
    public void close() {
        for (PluginRunner plugin : plugins.values()) {
            plugin.close();
        }
    }

    // ---- What a plugin asks of the app (`PluginHost`) ----------------------------------------

    @Override
    public Activity activity() {
        return screen.activity();
    }

    @Override
    public boolean allows(String permission) {
        return screen.allows(permission);
    }

    @Override
    public void ask(String plugin, String[] permissions, Runnable then) {
        screen.ask(plugin, permissions, then);
    }

    @Override
    public void startActivity(Intent intent, Plugin.Result then) {
        if (!screen.open(intent, then::give)) {
            then.give(false, null);
        }
    }

    @Override
    public void emit(String plugin, String event, Object value) {
        JavaOnlyMap told = new JavaOnlyMap();
        told.putString("plugin", plugin);
        told.putString("event", event);
        told.put("value", forPage(value));
        screen.tell("plugins", told);
    }

    /** Plain data as Lynx takes it. */
    private static Object forPage(Object value) {
        if (value instanceof Map) {
            JavaOnlyMap map = new JavaOnlyMap();
            ((Map<?, ?>) value).forEach((key, item) -> map.put((String) key, forPage(item)));
            return map;
        }
        if (value instanceof List) {
            JavaOnlyArray list = new JavaOnlyArray();
            for (Object item : (List<?>) value) {
                list.add(forPage(item));
            }
            return list;
        }
        return value;
    }
}

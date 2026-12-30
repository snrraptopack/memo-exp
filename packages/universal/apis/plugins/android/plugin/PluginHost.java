package dev.auwla.plugin;

import android.app.Activity;
import android.content.Intent;

/** What the app does for its plugins (`dev.auwla.host.PluginsApi`). A plugin uses it through `Plugin`. */
public interface PluginHost {

    Activity activity();

    boolean allows(String permission);

    /** Ask the person, on the screen's thread, then run `then` there. `plugin` is who asks. */
    void ask(String plugin, String[] permissions, Runnable then);

    /** Open another app, on the screen's thread. `then` gets what it gives back there. */
    void startActivity(Intent intent, Plugin.Result then);

    /** Tell the page. `value` holds plain data alone. */
    void emit(String plugin, String event, Object value);
}

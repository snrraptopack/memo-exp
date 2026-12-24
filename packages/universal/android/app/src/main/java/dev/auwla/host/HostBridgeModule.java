package dev.auwla.host;

import android.content.Context;
import android.util.Log;

import androidx.annotation.Keep;

import com.lynx.jsbridge.LynxMethod;
import com.lynx.jsbridge.LynxModule;
import com.lynx.react.bridge.ReadableMap;

/**
 * The page's bridge to this app: `NativeModules.AuwlaHost.send(channel, message)`, which the
 * page's background thread calls (`lynx/host/bridge.ts`). The channels are the ones the page sends to
 * the desktop host too (`lynx/page.ts`, `lynx/network/messages.ts`).
 *
 * Lynx makes the module itself, for each page, and hands it the `PageHost` it was registered
 * with (`MainActivity`).
 */
@Keep
public final class HostBridgeModule extends LynxModule {

    /** The module's name in the page: `NativeModules.AuwlaHost`. */
    static final String NAME = "AuwlaHost";

    private static final String TAG = "AuwlaHost";

    /** The app around the page. */
    private final PageHost host;

    public HostBridgeModule(Context context, Object host) {
        super(context, host);
        this.host = (PageHost) host;
    }

    /** One message from the page: what it is about, and its values. */
    @LynxMethod
    public void send(String channel, ReadableMap message) {
        switch (channel) {
            case "storage-change":
                // `{ key, text }`, with a null text for a key the app removed.
                String text = message.isNull("text") ? null : message.getString("text");
                host.saveValue(message.getString("key"), text);
                break;

            case "cookie-write":
                host.writeCookie(message.getString("url"), message.getString("text"), message.getInt("number"));
                break;

            case "network-request":
                host.network().send(message);
                break;

            case "network-abort":
                host.network().abort(message.getInt("id"));
                break;

            case "host-call":
                host.calls().call(message);
                break;

            case "open-link":
                host.openLink(message.getString("url"));
                break;

            case "page-history":
                host.keepHistory(message.getString("history"));
                break;

            case "page-note":
                host.note(message.getString("text"));
                break;

            case "leave":
                host.leave();
                break;

            case "theme-color":
                host.showThemeColor(message.isNull("color") ? null : message.getString("color"));
                break;

            case "window-title":
            case "window-menu":
                // A phone's app has no title bar and no menu bar to show these in.
                break;

            default:
                Log.w(TAG, "The page sent \"" + channel + "\", which this app does not know.");
        }
    }
}

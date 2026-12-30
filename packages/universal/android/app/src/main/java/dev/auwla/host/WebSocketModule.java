package dev.auwla.host;

import android.util.Log;

import androidx.annotation.Keep;

import com.lynx.jsbridge.LynxContextModule;
import com.lynx.jsbridge.LynxMethod;
import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;
import com.lynx.tasm.behavior.LynxContext;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * WebSockets for the page, which live data uses (`lynx/network/background-sockets.ts`).
 *
 * It has the name, methods and events of the module in Lynx's devtool library, so the page uses
 * either one the same way. The app has its own because that library brings a whole second
 * JavaScript engine (V8) with it, for Lynx's debugger.
 *
 * The page picks a number for each socket, and every event carries it:
 *
 * - `websocketOpen`: `{ id, protocol }`
 * - `websocketMessage`: `{ id, type: "text" | "binary", data }`, binary data as Base64
 * - `websocketClosed`: `{ id, code, reason }`
 * - `websocketFailed`: `{ id, message }`, after which the socket sends nothing more
 */
@Keep
public final class WebSocketModule extends LynxContextModule {

    /** The module's name in the page: `NativeModules.LynxWebSocketModule`. */
    static final String NAME = "LynxWebSocketModule";

    private static final String TAG = "AuwlaWebSocket";

    /**
     * One client for every socket. It never times out waiting for a message, since a live socket
     * may stay silent for hours. Instead it pings the server, so a connection that has died, as
     * when the phone changes networks, fails soon and the page connects again.
     */
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .pingInterval(30, TimeUnit.SECONDS)
            .build();

    /** The page's sockets by number, from when each starts to connect until it ends. */
    private final Map<Integer, WebSocket> sockets = new ConcurrentHashMap<>();

    /** `CLIENT`, with the app's cookies: a socket is signed in as the app's requests are. */
    private final OkHttpClient client;

    public WebSocketModule(LynxContext context, Object cookies) {
        super(context, cookies);
        this.client = CLIENT.newBuilder().cookieJar((Cookies) cookies).build();
    }

    /** Open socket `number` to `url` (`ws:` or `wss:`), offering the server `protocols`. */
    @LynxMethod
    public void connect(String url, ReadableArray protocols, ReadableMap options, double number) {
        int id = (int) number;
        Request request;
        try {
            Request.Builder builder = new Request.Builder().url(url);
            if (protocols != null && protocols.size() > 0) {
                builder.header("Sec-WebSocket-Protocol", joined(protocols));
            }
            request = builder.build();
        } catch (IllegalArgumentException error) {
            // Not an address a socket can open.
            sendFailed(id, error.getMessage());
            return;
        }

        // Together, so a socket that fails at once is known by the time it says so (`ended`).
        synchronized (sockets) {
            sockets.put(id, client.newWebSocket(request, new Listener(id)));
        }
    }

    /** Send `text` on socket `number`. */
    @LynxMethod
    public void send(String text, double number) {
        int id = (int) number;
        WebSocket socket = sockets.get(id);
        // `send` refuses a message when the socket is closing or has too much waiting.
        if (socket == null || !socket.send(text)) {
            Log.w(TAG, "Socket " + id + " is not open, so a message was not sent.");
        }
    }

    /** Close socket `number`. `websocketClosed` follows once the server has answered. */
    @LynxMethod
    public void close(double code, String reason, double number) {
        WebSocket socket = sockets.get((int) number);
        if (socket == null) {
            return;
        }

        try {
            socket.close((int) code, reason);
        } catch (IllegalArgumentException error) {
            // A code that may not be sent, such as 1006 for a socket the page gave up on: end the
            // connection without a goodbye.
            socket.cancel();
        }
    }

    /** The page is going: end its sockets. */
    @Override
    public void destroy() {
        super.destroy();
        synchronized (sockets) {
            for (WebSocket socket : sockets.values()) {
                socket.cancel();
            }
            sockets.clear();
        }
    }

    /** What happens to one socket, passed on to the page. OkHttp calls it on a thread of its own. */
    private final class Listener extends WebSocketListener {

        private final int id;

        Listener(int id) {
            this.id = id;
        }

        @Override
        public void onOpen(WebSocket socket, Response response) {
            JavaOnlyMap event = eventFor(id);
            event.putString("protocol", response.header("Sec-WebSocket-Protocol", ""));
            sendEvent("websocketOpen", event);
        }

        @Override
        public void onMessage(WebSocket socket, String text) {
            JavaOnlyMap event = eventFor(id);
            event.putString("type", "text");
            event.putString("data", text);
            sendEvent("websocketMessage", event);
        }

        @Override
        public void onMessage(WebSocket socket, ByteString bytes) {
            JavaOnlyMap event = eventFor(id);
            event.putString("type", "binary");
            event.putString("data", bytes.base64());
            sendEvent("websocketMessage", event);
        }

        @Override
        public void onClosing(WebSocket socket, int code, String reason) {
            // The server is closing: answer it, which leads to `onClosed`. A close frame may carry
            // no code, which OkHttp reports as 1005, and 1005 may not be sent back.
            socket.close(code == 1005 ? 1000 : code, null);
        }

        @Override
        public void onClosed(WebSocket socket, int code, String reason) {
            if (!ended(id)) {
                return;
            }
            JavaOnlyMap event = eventFor(id);
            event.putInt("code", code);
            event.putString("reason", reason);
            sendEvent("websocketClosed", event);
        }

        @Override
        public void onFailure(WebSocket socket, Throwable error, Response response) {
            if (ended(id)) {
                sendFailed(id, error.getMessage());
            }
        }
    }

    /** Forget socket `id`, which has ended. False when the page itself has gone (`destroy`). */
    private boolean ended(int id) {
        synchronized (sockets) {
            return sockets.remove(id) != null;
        }
    }

    /** Tell the page that socket `id` failed, and why. */
    private void sendFailed(int id, String message) {
        JavaOnlyMap event = eventFor(id);
        event.putString("message", message == null ? "the connection failed" : message);
        sendEvent("websocketFailed", event);
    }

    /** Send the page a global event, which carries its values as one argument. */
    private void sendEvent(String name, JavaOnlyMap event) {
        JavaOnlyArray arguments = new JavaOnlyArray();
        arguments.pushMap(event);
        mLynxContext.sendGlobalEvent(name, arguments);
    }

    /** An event's values, starting with the number of the socket it is about. */
    private static JavaOnlyMap eventFor(int id) {
        JavaOnlyMap event = new JavaOnlyMap();
        event.putInt("id", id);
        return event;
    }

    /** The protocols as the request's header lists them: `chat, superchat`. */
    private static String joined(ReadableArray protocols) {
        StringBuilder list = new StringBuilder();
        for (int index = 0; index < protocols.size(); index++) {
            if (index > 0) {
                list.append(", ");
            }
            list.append(protocols.getString(index));
        }
        return list.toString();
    }
}

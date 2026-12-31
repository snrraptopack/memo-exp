package dev.auwla.host;

import android.content.Context;

import com.lynx.react.bridge.JavaOnlyArray;
import com.lynx.react.bridge.JavaOnlyMap;
import com.lynx.react.bridge.ReadableArray;
import com.lynx.react.bridge.ReadableMap;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.CookieJar;
import okhttp3.Dispatcher;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import okio.BufferedSource;
import okio.ByteString;

/**
 * The page's requests (`fetch`), made with OkHttp. This is the phone's counterpart of the desktop
 * host's network (`desktop/host-network.js`), with the same messages (`lynx/network/messages.ts`).
 *
 * The page numbers each request. The response goes back in parts, as global events that carry the
 * number: the head as soon as it arrives, each chunk of the body as it comes, then the end, or an
 * error. So the page reads a live stream as the server writes it.
 *
 * The app makes them itself because Lynx's own network does two things live data can't live with:
 * it ends a stream that stays quiet for 10 seconds, and it never stops a request the page called
 * off, so each one left holds a connection for good.
 */
final class PageNetwork {

    /** The event the parts of each response go to the page as. */
    private static final String RESPONSE = "network-response";

    /** The most bytes of a body sent to the page at once. */
    private static final int CHUNK_SIZE = 64 * 1024;

    /** What a request that must carry a body sends when the page gave none. */
    private static final byte[] NO_BYTES = new byte[0];

    /**
     * One client for every request, so they share connections. A response may stay quiet as long
     * as it likes, as in a browser: a live stream has nothing to send until something changes.
     */
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .dispatcher(roomForLiveStreams())
            .build();

    /** The same client for a request that wants the redirect itself, and not where it leads. */
    private static final OkHttpClient NOT_FOLLOWING = CLIENT.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .build();

    /** Sends an event to the page. Called on OkHttp's threads. */
    interface Events {
        void send(String name, JavaOnlyArray arguments);
    }

    /** Where the files are that the person picked. */
    private final Context context;

    private final Events events;

    /** The app's cookies, which go with its requests. */
    private final Cookies cookies;

    /** The requests still running, by number. */
    private final Map<Integer, Call> running = new ConcurrentHashMap<>();

    PageNetwork(Context context, Events events, Cookies cookies) {
        this.context = context;
        this.events = events;
        this.cookies = cookies;
    }

    /**
     * How many requests run at once. OkHttp's own five for one server would soon all be taken by
     * live streams, which stay open, and everything after them would wait.
     */
    private static Dispatcher roomForLiveStreams() {
        Dispatcher dispatcher = new Dispatcher();
        dispatcher.setMaxRequests(128);
        dispatcher.setMaxRequestsPerHost(64);
        return dispatcher;
    }

    // ---- What the page asks for ----------------------------------------------------------------

    /** Make a request: `{ id, url, method, headers, body, redirect, cookies }`. */
    void send(ReadableMap message) {
        int id = message.getInt("id");
        String redirect = message.getString("redirect");
        Request request;
        try {
            request = requestFrom(message);
        } catch (IllegalArgumentException error) {
            // Not an address, a method or a header a request can have.
            sendError(id, error);
            return;
        }

        OkHttpClient client = redirect == null || redirect.equals("follow") ? CLIENT : NOT_FOLLOWING;
        CookieJar jar = cookiesFor(message.getString("cookies"), request);
        // A client made from another shares its connections, so one for each request costs little.
        Call call = client.newBuilder().cookieJar(jar).build().newCall(request);
        running.put(id, call);
        call.enqueue(new Callback() {
            @Override
            public void onResponse(Call call, Response response) {
                try (Response open = response) {
                    if ("error".equals(redirect) && open.isRedirect()) {
                        throw new IOException("the server answered with a redirect, which this request does not allow.");
                    }
                    sendResponse(id, call, open);
                } catch (IOException error) {
                    failed(id, call, error);
                } finally {
                    running.remove(id, call);
                }
            }

            @Override
            public void onFailure(Call call, IOException error) {
                failed(id, call, error);
                running.remove(id, call);
            }
        });
    }

    /** The cookies a request may use, by its `cookies` (`lynx/network/messages.ts`). */
    private CookieJar cookiesFor(String which, Request request) {
        if ("include".equals(which)) {
            return cookies;
        }
        return "same-origin".equals(which) ? cookies.onlyFor(request.url()) : CookieJar.NO_COOKIES;
    }

    /** Stop request `id`, which the page no longer wants. Nothing more is sent for it. */
    void abort(int id) {
        Call call = running.remove(id);
        if (call != null) {
            call.cancel();
        }
    }

    /** The page is going: stop its requests. */
    void close() {
        for (Integer id : running.keySet()) {
            abort(id);
        }
    }

    // ---- The request ---------------------------------------------------------------------------

    private Request requestFrom(ReadableMap message) {
        Headers.Builder headers = new Headers.Builder();
        ReadableArray pairs = message.getArray("headers");
        for (int index = 0; pairs != null && index < pairs.size(); index++) {
            ReadableArray pair = pairs.getArray(index);
            headers.add(pair.getString(0), pair.getString(1));
        }

        String method = message.getString("method");
        return new Request.Builder()
                .url(message.getString("url"))
                .headers(headers.build())
                .method(method, bodyFrom(method, message.getMap("body")))
                .build();
    }

    /**
     * The request's body: text as UTF-8, or the bytes base64 stands for. Its type is already among
     * the headers, so none is given here. OkHttp wants a body with POST, PUT and PATCH even when
     * the page sends none, and refuses one with GET and HEAD.
     */
    private RequestBody bodyFrom(String method, ReadableMap body) {
        if (body != null && body.hasKey("parts")) {
            return new PartsBody(partsIn(body.getArray("parts")));
        }
        byte[] bytes = null;
        if (body != null) {
            bytes = bytesIn(body);
        } else if (method.equals("POST") || method.equals("PUT") || method.equals("PATCH")) {
            bytes = NO_BYTES;
        }
        return bytes == null ? null : RequestBody.create((MediaType) null, bytes);
    }

    /** Bytes the page sent: a text's as UTF-8, or the ones base64 stands for. */
    private static byte[] bytesIn(ReadableMap sent) {
        if (sent.hasKey("text")) {
            return ByteString.encodeUtf8(sent.getString("text")).toByteArray();
        }
        ByteString decoded = ByteString.decodeBase64(sent.getString("base64"));
        return decoded == null ? NO_BYTES : decoded.toByteArray();
    }

    /** The parts of a body that has a picked file in it, such as a form with a photo. */
    private List<PartsBody.Part> partsIn(ReadableArray sent) {
        List<PartsBody.Part> parts = new ArrayList<>();
        for (int index = 0; index < sent.size(); index++) {
            ReadableMap part = sent.getMap(index);
            if (part.hasKey("file")) {
                File file = PickedFiles.file(context, part.getInt("file"));
                parts.add(new PartsBody.Part(file, part.getInt("from"), part.getInt("to")));
            } else {
                parts.add(new PartsBody.Part(bytesIn(part)));
            }
        }
        return parts;
    }

    // ---- The response --------------------------------------------------------------------------

    /** Send the response's parts as they arrive, until its end or until the page stops it. */
    private void sendResponse(int id, Call call, Response response) throws IOException {
        JavaOnlyMap head = part(id, "head");
        head.putInt("status", response.code());
        head.putString("statusText", response.message());
        head.putArray("headers", headerPairs(response.headers()));
        head.putString("url", response.request().url().toString());
        head.putBoolean("redirected", response.priorResponse() != null);
        sendPart(call, head);

        ResponseBody body = response.body();
        if (body != null) {
            // `read` gives what has arrived, and waits only while there is nothing.
            BufferedSource source = body.source();
            Buffer arrived = new Buffer();
            while (source.read(arrived, CHUNK_SIZE) != -1) {
                byte[] bytes = arrived.readByteArray();
                int whole = endOfCharacters(bytes);
                // The start of a character waits for the rest of it.
                arrived.write(bytes, whole, bytes.length - whole);
                sendChunk(id, call, bytes, whole);
            }
            byte[] left = arrived.readByteArray();
            sendChunk(id, call, left, left.length);
        }

        sendPart(call, part(id, "end"));
    }

    /**
     * Send the first `length` of `bytes`: as text if they are UTF-8, which costs the page nothing to read, and as base64
     * if they are not. So does a text with a NUL in it, where the way to the page would take it for the end.
     */
    private void sendChunk(int id, Call call, byte[] bytes, int length) {
        if (length == 0) {
            return;
        }
        JavaOnlyMap chunk = part(id, "chunk");
        String text = textOf(bytes, length);
        if (text != null && text.indexOf('\0') == -1) {
            chunk.putString("text", text);
        } else {
            chunk.putString("base64", ByteString.of(bytes, 0, length).base64());
        }
        sendPart(call, chunk);
    }

    /** The text that these bytes are, or null if they are not UTF-8. */
    private static String textOf(byte[] bytes, int length) {
        try {
            // A new decoder refuses what is no UTF-8, where `new String` would write U+FFFD for it.
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes, 0, length)).toString();
        } catch (CharacterCodingException error) {
            return null;
        }
    }

    /** How many of `bytes` end where a character does: all, or all but the one to three with which a longer one begins. */
    private static int endOfCharacters(byte[] bytes) {
        for (int back = 1; back <= 3 && back <= bytes.length; back++) {
            int value = bytes[bytes.length - back] & 0xff;
            if (value < 0x80) {
                return bytes.length;
            }
            if (value >= 0xc0) {
                int size = value < 0xe0 ? 2 : value < 0xf0 ? 3 : 4;
                return size > back ? bytes.length - back : bytes.length;
            }
        }
        return bytes.length;
    }

    /** Each header as `[name, value]`, the name in lower case. Each cookie is a pair of its own. */
    private static JavaOnlyArray headerPairs(Headers headers) {
        JavaOnlyArray pairs = new JavaOnlyArray();
        for (int index = 0; index < headers.size(); index++) {
            JavaOnlyArray pair = new JavaOnlyArray();
            pair.pushString(headers.name(index).toLowerCase(Locale.ROOT));
            pair.pushString(headers.value(index));
            pairs.pushArray(pair);
        }
        return pairs;
    }

    /** A request that did not finish. One the page stopped is not a failure, and says nothing. */
    private void failed(int id, Call call, IOException error) {
        if (!call.isCanceled()) {
            sendError(id, error);
        }
    }

    private void sendError(int id, Exception error) {
        JavaOnlyMap failure = part(id, "error");
        failure.putString("message", error.getMessage() == null ? error.toString() : error.getMessage());
        send(failure);
    }

    /** Send a part of `call`'s response, unless the page has stopped it. */
    private void sendPart(Call call, JavaOnlyMap part) {
        if (!call.isCanceled()) {
            send(part);
        }
    }

    private void send(JavaOnlyMap part) {
        JavaOnlyArray arguments = new JavaOnlyArray();
        arguments.pushMap(part);
        events.send(RESPONSE, arguments);
    }

    /** One part of request `id`'s response, to fill in. */
    private static JavaOnlyMap part(int id, String kind) {
        JavaOnlyMap part = new JavaOnlyMap();
        part.putInt("id", id);
        part.putString("kind", kind);
        return part;
    }
}

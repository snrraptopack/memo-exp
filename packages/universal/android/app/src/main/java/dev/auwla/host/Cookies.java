package dev.auwla.host;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;

/**
 * The app's cookies, which a browser would keep for the page: what each server sets, sent back with
 * later requests and sockets to it. So signing in works as it does on the web, with nothing for the
 * app to do. OkHttp knows the rules, such as which server a cookie goes back to; this keeps them.
 * The desktop's counterpart is `desktop/cookies.js`.
 *
 * A cookie with a lifetime (`Max-Age` or `Expires`) is kept in a file. One without lasts until the
 * app is closed, as it does until a browser is.
 *
 * The page reads and writes them with `document.cookie`, except those marked `HttpOnly`, which it is
 * never given.
 */
final class Cookies implements CookieJar {

    /** Between a cookie's server and its text on a line of the file. Neither can hold one. */
    private static final String SEPARATOR = "\t";

    private final File file;

    /** Every cookie, the oldest first. */
    private final List<Cookie> cookies = new ArrayList<>();

    private Cookies(File file) {
        this.file = file;
    }

    /**
     * The cookies kept in `file`. A missing file, or one that can't be read, gives none: the person
     * signs in again, which beats an app that does not open.
     */
    static Cookies open(File file) {
        Cookies jar = new Cookies(file);
        if (!file.exists()) {
            return jar;
        }

        try {
            for (String line : Files.readAllLines(file.toPath(), StandardCharsets.UTF_8)) {
                Cookie cookie = readLine(line);
                if (cookie != null) {
                    jar.cookies.add(cookie);
                }
            }
        } catch (IOException error) {
            jar.cookies.clear();
        }
        return jar;
    }

    /**
     * These cookies, for a request that may use only those of its own server, `url`'s: none go
     * with it, or are kept, once it is redirected to another.
     */
    CookieJar onlyFor(HttpUrl url) {
        return new CookieJar() {
            @Override
            public void saveFromResponse(HttpUrl from, List<Cookie> set) {
                if (sameOrigin(from, url)) {
                    Cookies.this.saveFromResponse(from, set);
                }
            }

            @Override
            public List<Cookie> loadForRequest(HttpUrl to) {
                return sameOrigin(to, url) ? Cookies.this.loadForRequest(to) : Collections.emptyList();
            }
        };
    }

    private static boolean sameOrigin(HttpUrl one, HttpUrl other) {
        return one.scheme().equals(other.scheme())
                && one.host().equals(other.host())
                && one.port() == other.port();
    }

    // ---- What OkHttp asks for --------------------------------------------------------------------

    /** Keep the cookies a response from `url` set. Called on OkHttp's threads. */
    @Override
    public synchronized void saveFromResponse(HttpUrl url, List<Cookie> set) {
        if (set.isEmpty()) {
            return;
        }

        boolean readableChanged = false;
        for (Cookie cookie : set) {
            Cookie before = sameAs(cookie);
            readableChanged |= !cookie.httpOnly() || (before != null && !before.httpOnly());
            cookies.remove(before);
            // One already expired is how a server removes a cookie, which the next step does.
            cookies.add(cookie);
        }
        dropExpired();
        write();
        if (readableChanged) {
            tellWatcher();
        }
    }

    /** The cookie that `cookie` takes the place of, or null. */
    private Cookie sameAs(Cookie cookie) {
        for (Cookie known : cookies) {
            if (known.name().equals(cookie.name())
                    && known.domain().equals(cookie.domain())
                    && known.path().equals(cookie.path())) {
                return known;
            }
        }
        return null;
    }

    /** The cookies that go with a request to `url`. Called on OkHttp's threads. */
    @Override
    public synchronized List<Cookie> loadForRequest(HttpUrl url) {
        dropExpired();

        // A server on the PC being developed on, through the cable: browsers trust it as much as
        // HTTPS, so it gets the cookies marked `Secure` too.
        HttpUrl target = url.host().equals("localhost") || url.host().equals("127.0.0.1")
                ? url.newBuilder().scheme("https").build()
                : url;

        List<Cookie> sent = new ArrayList<>();
        for (Cookie cookie : cookies) {
            if (cookie.matches(target)) {
                sent.add(cookie);
            }
        }
        // The most specific path first, as servers expect where two cookies share a name.
        sent.sort((one, other) -> other.path().length() - one.path().length());
        return sent;
    }

    // ---- What the page asks for (`lynx/saved/document-cookie.ts`) ---------------------------------------

    /** Hears of what the page may read, each time that has changed. */
    interface Watcher {
        /** `readable` is `Cookies.readable()`, and `written` the number of the page's last write that is in it. */
        void changed(String readable, int written);
    }

    private Watcher watcher;

    /** The number of the page's last write that the jar has. */
    private int written = 0;

    synchronized void watch(Watcher watcher) {
        this.watcher = watcher;
    }

    /** Told while the jar is held, so that two changes reach the page in their order. */
    private void tellWatcher() {
        if (watcher != null) {
            watcher.changed(readable(), written);
        }
    }

    /**
     * The cookies the page's scripts may read, as JSON: those not marked `HttpOnly`. The page has the same rules for them
     * as the desktop's host (`desktop/cookie-rules.d.ts`, `Cookie`).
     */
    synchronized String readable() {
        dropExpired();
        JSONArray found = new JSONArray();
        try {
            for (Cookie cookie : cookies) {
                if (!cookie.httpOnly()) {
                    found.put(new JSONObject()
                            .put("name", cookie.name())
                            .put("value", cookie.value())
                            .put("domain", cookie.domain())
                            .put("ownHostOnly", cookie.hostOnly())
                            .put("path", cookie.path())
                            .put("secure", cookie.secure())
                            .put("httpOnly", false)
                            .put("expires", cookie.persistent() ? (Object) cookie.expiresAt() : JSONObject.NULL));
                }
            }
        } catch (JSONException error) {
            // `put` refuses only a null name.
            throw new IllegalStateException(error);
        }
        return found.toString();
    }

    /**
     * Keep what the page at `url` set with `document.cookie`, its write number `number`. A script can neither make a
     * cookie that scripts may not read nor replace one.
     */
    synchronized void write(String url, String text, int number) {
        written = number;
        HttpUrl from = HttpUrl.parse(url);
        Cookie cookie = from == null ? null : Cookie.parse(from, text);
        Cookie before = cookie == null ? null : sameAs(cookie);
        if (cookie == null || cookie.httpOnly() || (before != null && before.httpOnly())) {
            // The page has shown it since, and must hear that it is not there.
            tellWatcher();
        } else {
            saveFromResponse(from, Collections.singletonList(cookie));
        }
    }

    private void dropExpired() {
        long now = System.currentTimeMillis();
        cookies.removeIf((cookie) -> cookie.expiresAt() <= now);
    }

    // ---- The file --------------------------------------------------------------------------------

    /**
     * A line of the file: the cookie's server, then the text that would set it again. OkHttp reads
     * the text back as it reads a server's own.
     */
    private static Cookie readLine(String line) {
        int separator = line.indexOf(SEPARATOR);
        if (separator == -1) {
            return null;
        }
        HttpUrl server = HttpUrl.parse("https://" + line.substring(0, separator) + "/");
        return server == null ? null : Cookie.parse(server, line.substring(separator + 1));
    }

    /**
     * Write the cookies that have a lifetime: first to a file beside it, then renamed over it, so a
     * write cut short never leaves half a file. One that fails leaves them for this run only.
     */
    private void write() {
        StringBuilder text = new StringBuilder();
        for (Cookie cookie : cookies) {
            if (cookie.persistent()) {
                String domain = cookie.domain();
                // An IPv6 address stands in brackets in an address.
                String server = domain.contains(":") ? "[" + domain + "]" : domain;
                text.append(server).append(SEPARATOR).append(cookie).append('\n');
            }
        }

        File written = new File(file.getPath() + ".new");
        try (FileOutputStream output = new FileOutputStream(written)) {
            output.write(text.toString().getBytes(StandardCharsets.UTF_8));
            output.getFD().sync();
        } catch (IOException error) {
            return;
        }
        written.renameTo(file);
    }
}

package dev.auwla.host;

import java.net.CookieHandler;
import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import okhttp3.Cookie;
import okhttp3.HttpUrl;

/**
 * The app's cookies, for what is not fetched by the page itself: a picture (`<img>`), which Fresco loads, and a film or
 * a sound, which ExoPlayer does. Both use Android's own connections, and those ask the process's one `CookieHandler`.
 * So a photo that only a signed-in person may see shows, as in a browser.
 *
 * Each server gets its own cookies and no other's (`Cookies`). What such an answer sets is not kept.
 */
final class MediaCookies extends CookieHandler {

    private final Cookies cookies;

    MediaCookies(Cookies cookies) {
        this.cookies = cookies;
    }

    /** The `Cookie` header for a request to `address`. Called on the threads that load. */
    @Override
    public Map<String, List<String>> get(URI address, Map<String, List<String>> requestHeaders) {
        HttpUrl url = HttpUrl.get(address);
        if (url == null) {
            return Collections.emptyMap();
        }

        List<String> pairs = new ArrayList<>();
        for (Cookie cookie : cookies.loadForRequest(url)) {
            pairs.add(cookie.name() + "=" + cookie.value());
        }
        return pairs.isEmpty()
                ? Collections.emptyMap()
                : Collections.singletonMap("Cookie", Collections.singletonList(String.join("; ", pairs)));
    }

    @Override
    public void put(URI address, Map<String, List<String>> responseHeaders) {}
}

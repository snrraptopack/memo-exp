import Foundation

/**
 * The app's cookies, which a browser would keep for the page: what each server sets, sent back with later requests and
 * sockets to it. So signing in works as it does on the web. The iPhone knows which server a cookie goes back to, and keeps
 * those with a lifetime in a file. It is `Cookies.java` on Android, and `desktop/cookies.js` on the desktop.
 *
 * The page reads and writes them with `document.cookie`, except those marked `HttpOnly`, which it is never given.
 */
final class Cookies {
    /** What the page may read has changed: the cookies as JSON, and the number of the page's last write that is in them. */
    var onChange: ((_ readable: String, _ written: Int) -> Void)?

    private let jar = HTTPCookieStorage.shared

    /** The page writes from the screen's thread, and answers come on the network's. */
    private let lock = NSLock()

    /** The number of the page's last write that the jar has. */
    private var written = 0

    init() {
        jar.cookieAcceptPolicy = .always
    }

    // ---- For the network -------------------------------------------------------------------

    /** The `Cookie` header of a request or a socket to `url`. */
    func header(for url: URL) -> String? {
        lock.lock()
        defer { lock.unlock() }
        // The most specific path first, as servers expect where two cookies share a name.
        let sent = (jar.cookies(for: asKept(url)) ?? []).sorted { $0.path.count > $1.path.count }
        return HTTPCookie.requestHeaderFields(with: sent)["Cookie"]
    }

    /** Keep the cookies that `response` set. */
    func keep(from response: HTTPURLResponse) {
        guard let url = response.url, let set = response.value(forHTTPHeaderField: "Set-Cookie") else {
            return
        }
        lock.lock()
        defer { lock.unlock() }
        take(Self.apart(set).compactMap { parse($0, at: url) })
    }

    /**
     * The cookies in `set`, each as its server wrote it. The iPhone joins several `Set-Cookie` headers with commas, and a
     * cookie may have commas of its own, in its date or its value. A new one begins where a name and `=` come next.
     */
    static func apart(_ set: String) -> [String] {
        let marked = set.replacingOccurrences(of: #",\s*(?=[^\s;,=]+=)"#, with: "\n", options: .regularExpression)
        return marked.components(separatedBy: "\n")
    }

    /** The cookie that `text` sets for the server at `url`, unless it is one for another server. */
    private func parse(_ text: String, at url: URL) -> HTTPCookie? {
        let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": text], for: asKept(url)).first
        return cookie.flatMap { belongs($0, to: url) ? $0 : nil }
    }

    /**
     * `url` as the jar looks it up. It knows no sockets. And a server on the Mac being developed on is trusted as much as
     * HTTPS, as in a browser, so it gets the cookies marked `Secure` too.
     */
    private func asKept(_ url: URL) -> URL {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else {
            return url
        }
        let isSafe = parts.scheme == "https" || parts.scheme == "wss" || ["localhost", "127.0.0.1"].contains(parts.host)
        parts.scheme = isSafe ? "https" : "http"
        return parts.url ?? url
    }

    /** Whether the server at `url` may set `cookie`: for itself, or for the domain it is in. */
    private func belongs(_ cookie: HTTPCookie, to url: URL) -> Bool {
        let host = url.host?.lowercased() ?? ""
        let domain = ownDomain(cookie)
        return host == domain || host.hasSuffix(".\(domain)")
    }

    // ---- For the page (`lynx/saved/document-cookie.ts`) ------------------------------------

    /** The cookies the page's scripts may read, as JSON (`desktop/cookie-rules.d.ts`, `Cookie`). */
    func readable() -> String {
        lock.lock()
        defer { lock.unlock() }
        return readableNow()
    }

    /**
     * Keep what the page at `address` set with `document.cookie`, its write number `number`. A script can neither make a
     * cookie that scripts may not read nor replace one.
     */
    func write(_ text: String, at address: String, number: Int) {
        lock.lock()
        defer { lock.unlock() }
        written = number
        guard let url = URL(string: address), let cookie = parse(text, at: url),
              !cookie.isHTTPOnly, !same(as: cookie).contains(where: \.isHTTPOnly)
        else {
            // The page has shown it since, and must hear that it is not there.
            onChange?(readableNow(), written)
            return
        }
        take([cookie])
    }

    private func readableNow() -> String {
        let found: [[String: Any]] = (jar.cookies ?? []).filter { !$0.isHTTPOnly && !isOver($0) }.map { cookie in
            [
                "name": cookie.name,
                "value": cookie.value,
                "domain": ownDomain(cookie),
                "ownHostOnly": !cookie.domain.hasPrefix("."),
                "path": cookie.path,
                "secure": cookie.isSecure,
                "httpOnly": false,
                // Null for one that lasts until the app is closed.
                "expires": cookie.expiresDate.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull(),
            ]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: found) else {
            return "[]"
        }
        return String(decoding: data, as: UTF8.self)
    }

    // ---- The jar ---------------------------------------------------------------------------

    /** Keep `cookies`, each in the place of the one before it. */
    private func take(_ cookies: [HTTPCookie]) {
        var readableChanged = false
        for cookie in cookies {
            let before = same(as: cookie)
            readableChanged = readableChanged || !cookie.isHTTPOnly || before.contains { !$0.isHTTPOnly }
            before.forEach(jar.deleteCookie)
            // One that is over already is how a server, or the page, removes a cookie.
            if !isOver(cookie) {
                jar.setCookie(cookie)
            }
        }
        if readableChanged {
            onChange?(readableNow(), written)
        }
    }

    /** The cookies that `cookie` takes the place of. */
    private func same(as cookie: HTTPCookie) -> [HTTPCookie] {
        (jar.cookies ?? []).filter { known in
            known.name == cookie.name && known.path == cookie.path && ownDomain(known) == ownDomain(cookie)
        }
    }

    private func isOver(_ cookie: HTTPCookie) -> Bool {
        cookie.expiresDate.map { $0 <= Date() } ?? false
    }

    /** The domain without the dot, with which the iPhone marks a cookie that also goes to the hosts under it. */
    private func ownDomain(_ cookie: HTTPCookie) -> String {
        (cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain).lowercased()
    }
}

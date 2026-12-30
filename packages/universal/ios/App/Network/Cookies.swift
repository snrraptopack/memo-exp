import Foundation

/**
 * The app's cookies, which a browser would keep for the page: what each server sets, sent back with later requests and
 * sockets to it. So signing in works as it does on the web. Which server a cookie goes back to, and until when, is in
 * `Cookie.swift`. It is `Cookies.java` on Android, and `desktop/cookies.js` on the desktop.
 *
 * A cookie with a lifetime is kept in a file. One without lasts until the app is closed, as it does until a browser is.
 *
 * The page reads and writes them with `document.cookie`, except those marked `HttpOnly`, which it is never given.
 */
final class Cookies {
    /** What the page may read has changed: the cookies as JSON, and the number of the page's last write that is in them. */
    var onChange: ((_ readable: String, _ written: Int) -> Void)?

    /** Every cookie, the oldest first. */
    private var all: [Cookie]

    private let file = AppFile("cookies.json")

    /** The page writes from the screen's thread, and answers come on the network's. */
    private let lock = NSLock()

    /** The number of the page's last write that is in `all`. */
    private var written = 0

    init() {
        // Without a file, or with one that cannot be read, the person signs in again.
        all = file.read([Cookie].self) ?? []
    }

    // ---- For the network -------------------------------------------------------------------

    /** The `Cookie` header of a request or a socket to `url`: `a=1; b=2`. None when none go to it. */
    func header(for url: URL) -> String? {
        lock.lock()
        defer { lock.unlock() }
        guard let address = CookieAddress(url) else {
            return nil
        }
        // The most specific path first, as servers expect where two cookies share a name. Then the oldest.
        let going = all.enumerated().filter { !$0.element.isOver && $0.element.goes(to: address) }.sorted { one, other in
            let (length, others) = (one.element.path.count, other.element.path.count)
            return length == others ? one.offset < other.offset : length > others
        }
        return going.isEmpty ? nil : going.map { "\($0.element.name)=\($0.element.value)" }.joined(separator: "; ")
    }

    /** Keep the cookies that `response` set. */
    func keep(from response: HTTPURLResponse) {
        guard let address = response.url.flatMap(CookieAddress.init),
              let set = response.value(forHTTPHeaderField: "Set-Cookie")
        else {
            return
        }
        lock.lock()
        defer { lock.unlock() }
        add(Self.apart(set).compactMap { Cookie($0, from: address) })
    }

    /**
     * The cookies in `set`, each as its server wrote it. The iPhone joins several `Set-Cookie` headers with commas, and a
     * cookie may have commas of its own, in its date or its value. A new one begins where a name and `=` come next.
     */
    static func apart(_ set: String) -> [String] {
        let marked = set.replacingOccurrences(of: #",\s*(?=[^\s;,=]+=)"#, with: "\n", options: .regularExpression)
        return marked.components(separatedBy: "\n")
    }

    // ---- For the page (`lynx/saved/document-cookie.ts`) ------------------------------------

    /** The cookies the page's scripts may read, as JSON. */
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
        guard let from = URL(string: address).flatMap(CookieAddress.init), let cookie = Cookie(text, from: from),
              !cookie.httpOnly, !all.contains(where: { $0.httpOnly && $0.isSame(as: cookie) })
        else {
            // The page has shown it since, and must hear that it is not there.
            onChange?(readableNow(), written)
            return
        }
        add([cookie])
    }

    private func readableNow() -> String {
        let readable = all.filter { !$0.httpOnly && !$0.isOver }
        return (try? JSONEncoder().encode(readable)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }

    // ---- The jar ---------------------------------------------------------------------------

    /** Keep `cookies`, each in the place of the one before it. */
    private func add(_ cookies: [Cookie]) {
        guard !cookies.isEmpty else {
            return
        }
        var readableChanged = false
        for cookie in cookies {
            if let place = all.firstIndex(where: { $0.isSame(as: cookie) }) {
                readableChanged = readableChanged || !cookie.httpOnly || !all[place].httpOnly
                all[place] = cookie
            } else {
                readableChanged = readableChanged || !cookie.httpOnly
                all.append(cookie)
            }
        }
        // One that is over already is how a server, or the page, removes a cookie.
        all.removeAll(where: \.isOver)
        file.write(all.filter { $0.expires != nil })
        if readableChanged {
            onChange?(readableNow(), written)
        }
    }
}

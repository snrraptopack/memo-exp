import Foundation

/**
 * The page's requests (`fetch`), with the same messages as on the desktop and on Android (`lynx/network/messages.ts`).
 *
 * The page numbers each request. The response goes back in parts that carry the number: the head as soon as it arrives, each
 * chunk of the body as it comes, then the end, or an error. So the page reads a live stream as the server writes it.
 */
final class PageNetwork: NSObject, URLSessionDataDelegate {
    /** The event the parts of each response go to the page as. */
    private static let response = "network-response"

    /** A request that goes on, and what the page said about it. */
    private final class Running {
        let id: Int
        let url: URL
        let body: Data?
        /** `follow`, `manual` or `error`. */
        let redirect: String
        /** `include`, `same-origin` or `omit`. */
        let cookies: String
        var redirected = false
        /** The first bytes of a character whose others are still to come. */
        var waiting = Data()

        init(id: Int, url: URL, body: Data?, message: [String: Any]) {
            self.id = id
            self.url = url
            self.body = body
            redirect = message["redirect"] as? String ?? "follow"
            cookies = message["cookies"] as? String ?? "same-origin"
        }

        /** Whether cookies go to `other`, and are kept from it. */
        func usesCookies(at other: URL) -> Bool {
            switch cookies {
            case "include": return true
            case "same-origin": return isSameOrigin(url, other)
            default: return false
            }
        }
    }

    private struct Refused: LocalizedError {
        let errorDescription: String?
    }

    private let send: (String, [String: Any]) -> Void
    private let cookies: Cookies

    /** One thing at a time: what the page asks, and what the servers answer. All below is used only here. */
    private let queue: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "dev.auwla.network"
        queue.maxConcurrentOperationCount = 1
        return queue
    }()

    private lazy var session: URLSession = {
        let settings = URLSessionConfiguration.default
        // Live streams stay open and take a place each. The iPhone's own six for one server would soon be gone.
        settings.httpMaximumConnectionsPerHost = 64
        // A response may stay quiet as long as it likes, as in a browser: a live stream has nothing to send until something
        // changes. A server that does not answer at all still fails, by the iPhone's own patience.
        settings.timeoutIntervalForRequest = 24 * 60 * 60
        settings.urlCache = nil
        // `Cookies` keeps them, since the page has a say in which go along.
        settings.httpCookieStorage = nil
        settings.httpShouldSetCookies = false
        return URLSession(configuration: settings, delegate: self, delegateQueue: queue)
    }()

    private var running: [Int: Running] = [:]
    private var tasks: [Int: URLSessionDataTask] = [:]

    init(cookies: Cookies, send: @escaping (String, [String: Any]) -> Void) {
        self.cookies = cookies
        self.send = send
    }

    // ---- What the page asks for ------------------------------------------------------------

    /** Make a request: `{ id, url, method, headers, body, redirect, cookies }`. */
    func start(_ message: [String: Any]) {
        guard let id = message["id"] as? Int else {
            return
        }
        queue.addOperation { [self] in
            do {
                let (request, asked) = try self.request(from: message, id: id)
                let task = session.dataTask(with: request)
                task.taskDescription = String(id)
                running[id] = asked
                tasks[id] = task
                task.resume()
            } catch {
                fail(id, error)
            }
        }
    }

    /** Stop request `id`, which the page no longer wants. Nothing more is sent for it. */
    func abort(_ id: Int) {
        queue.addOperation { [self] in
            running[id] = nil
            tasks.removeValue(forKey: id)?.cancel()
        }
    }

    private func request(from message: [String: Any], id: Int) throws -> (URLRequest, Running) {
        guard let address = message["url"] as? String, let url = URL(string: address),
              ["http", "https"].contains(url.scheme?.lowercased() ?? "")
        else {
            throw Refused(errorDescription: "\(message["url"] ?? "nothing") is no web address.")
        }

        let asked = Running(id: id, url: url, body: try body(from: message["body"]), message: message)
        var request = URLRequest(url: url)
        request.httpMethod = message["method"] as? String ?? "GET"
        for pair in message["headers"] as? [[String]] ?? [] where pair.count == 2 {
            request.addValue(pair[1], forHTTPHeaderField: pair[0])
        }
        request.httpBody = asked.body
        addCookies(to: &request, for: asked)
        return (request, asked)
    }

    /** The request's body: text as UTF-8, or the bytes base64 stands for. */
    private func body(from sent: Any?) throws -> Data? {
        guard let sent = sent as? [String: Any] else {
            return nil
        }
        guard let parts = sent["parts"] as? [[String: Any]] else {
            return bytes(in: sent)
        }
        return try parts.reduce(into: Data()) { whole, part in
            // A file the person picked, or a part of it, which this app keeps.
            if let file = part["file"] as? Int {
                whole.append(try PickedFiles.bytes(of: file, from: part["from"] as? Int ?? 0, to: part["to"] as? Int ?? 0))
            } else {
                whole.append(bytes(in: part))
            }
        }
    }

    private func addCookies(to request: inout URLRequest, for asked: Running) {
        // Whatever a redirected request still has is for the server before.
        request.setValue(nil, forHTTPHeaderField: "Cookie")
        if let url = request.url, asked.usesCookies(at: url), let header = cookies.header(for: url) {
            request.setValue(header, forHTTPHeaderField: "Cookie")
        }
    }

    // ---- What the servers answer -----------------------------------------------------------

    /** The request behind `task`, unless the page has stopped it. */
    private func goingOn(_ task: URLSessionTask) -> Running? {
        task.taskDescription.flatMap { Int($0) }.flatMap { running[$0] }
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        guard let asked = goingOn(task) else {
            completionHandler(nil)
            return
        }
        keepCookies(from: response, for: asked)

        switch asked.redirect {
        case "manual":
            // The page gets the redirect itself.
            completionHandler(nil)

        case "error":
            completionHandler(nil)
            forget(asked.id)
            task.cancel()
            fail(asked.id, Refused(errorDescription: "the server answered with a redirect, which this request does not allow."))

        default:
            asked.redirected = true
            var next = newRequest
            // Asked again in the same way, as after 307 and 308, it carries the same body.
            if next.httpMethod == task.originalRequest?.httpMethod, next.httpBody == nil {
                next.httpBody = asked.body
            }
            // Another server must not get what was meant for this one.
            if let from = response.url, let to = next.url, !isSameOrigin(from, to) {
                next.setValue(nil, forHTTPHeaderField: "Authorization")
            }
            addCookies(to: &next, for: asked)
            completionHandler(next)
        }
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let asked = goingOn(dataTask), let response = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            return
        }
        keepCookies(from: response, for: asked)
        sendPart(asked.id, "head", [
            "status": response.statusCode,
            // The iPhone does not give an app the server's words for it. HTTP/2 has none either.
            "statusText": "",
            "headers": headerPairs(response),
            "url": (response.url ?? asked.url).absoluteString,
            "redirected": asked.redirected,
        ])
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if let asked = goingOn(dataTask) {
            let bytes = asked.waiting + data
            let whole = endOfCharacters(bytes)
            asked.waiting = Data(bytes.suffix(bytes.count - whole))
            sendChunk(asked.id, Data(bytes.prefix(whole)))
        }
    }

    /**
     * Send some of a body: as text if it is UTF-8, which costs the page nothing to read, and as base64 if it is not. So does
     * a text with a NUL in it, where the way to the page may take it for the end.
     */
    private func sendChunk(_ id: Int, _ bytes: Data) {
        guard !bytes.isEmpty else {
            return
        }
        // Foundation's own reading leaves out a byte order mark at the start, which the page should have.
        let marked = bytes.starts(with: [0xEF, 0xBB, 0xBF])
        if !marked, !bytes.contains(0), let text = String(data: bytes, encoding: .utf8) {
            sendPart(id, "chunk", ["text": text])
        } else {
            sendPart(id, "chunk", ["base64": bytes.base64EncodedString()])
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let asked = goingOn(task) else {
            return
        }
        forget(asked.id)
        if let error {
            fail(asked.id, error)
        } else {
            sendChunk(asked.id, asked.waiting)
            sendPart(asked.id, "end")
        }
    }

    private func keepCookies(from response: HTTPURLResponse, for asked: Running) {
        if let url = response.url, asked.usesCookies(at: url) {
            cookies.keep(from: response)
        }
    }

    /** Each header as `[name, value]`, the name in lower case. Each cookie is a pair of its own. */
    private func headerPairs(_ response: HTTPURLResponse) -> [[String]] {
        response.allHeaderFields.flatMap { name, value -> [[String]] in
            let name = String(describing: name).lowercased()
            let value = String(describing: value)
            return name == "set-cookie" ? Cookies.apart(value).map { [name, $0] } : [[name, value]]
        }
    }

    // ---- To the page -----------------------------------------------------------------------

    private func forget(_ id: Int) {
        running[id] = nil
        tasks[id] = nil
    }

    private func fail(_ id: Int, _ error: Error) {
        sendPart(id, "error", ["message": error.localizedDescription])
    }

    private func sendPart(_ id: Int, _ kind: String, _ values: [String: Any] = [:]) {
        send(Self.response, values.merging(["id": id, "kind": kind]) { _, own in own })
    }
}

/** Bytes the page sent (`EncodedBytes`): a text's as UTF-8, or the ones base64 stands for. */
func bytes(in sent: [String: Any]) -> Data {
    if let text = sent["text"] as? String {
        return Data(text.utf8)
    }
    return (sent["base64"] as? String).flatMap { Data(base64Encoded: $0) } ?? Data()
}

/** How many of `bytes` end where a character does: all, or all but the one to three with which a longer one begins. */
private func endOfCharacters(_ bytes: Data) -> Int {
    for (back, byte) in zip(1..., bytes.suffix(3).reversed()) {
        if byte < 0x80 {
            return bytes.count
        }
        if byte >= 0xC0 {
            let size = byte < 0xE0 ? 2 : byte < 0xF0 ? 3 : 4
            return size > back ? bytes.count - back : bytes.count
        }
    }
    return bytes.count
}

private func isSameOrigin(_ one: URL, _ other: URL) -> Bool {
    func port(_ url: URL) -> Int { url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80) }
    return one.scheme?.lowercased() == other.scheme?.lowercased()
        && one.host?.lowercased() == other.host?.lowercased()
        && port(one) == port(other)
}

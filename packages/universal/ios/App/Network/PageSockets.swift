import Foundation

/**
 * The page's `WebSocket`s, which live data uses, with the same messages as on the desktop (`lynx/network/messages.ts`). The
 * page numbers each socket, and everything that happens to it goes back with the number. After an error a close always
 * follows, and after a close nothing more.
 */
final class PageSockets: NSObject, URLSessionWebSocketDelegate {
    /** The event that what happens to a socket goes to the page as. */
    private static let event = "socket-event"

    /** The close code of a socket that ended without a goodbye (RFC 6455, 7.1.5). */
    private static let lost = 1006

    /** How often the server is asked whether it is there, in seconds. So a connection that died is noticed. */
    private static let pingEvery: TimeInterval = 30

    /** The largest message a server may send, in bytes. The iPhone's own limit is one megabyte. */
    private static let largestMessage = 64 * 1024 * 1024

    private let send: (String, [String: Any]) -> Void
    private let cookies: Cookies

    /** One thing at a time: what the page asks, and what the servers say. All below is used only here. */
    private let queue: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "dev.auwla.sockets"
        queue.maxConcurrentOperationCount = 1
        return queue
    }()

    private lazy var session: URLSession = {
        let settings = URLSessionConfiguration.default
        settings.httpCookieStorage = nil
        settings.httpShouldSetCookies = false
        // A socket may stay silent for hours.
        settings.timeoutIntervalForRequest = 24 * 60 * 60
        return URLSession(configuration: settings, delegate: self, delegateQueue: queue)
    }()

    /** The page's sockets, from when each starts to connect until it ends. */
    private var sockets: [Int: URLSessionWebSocketTask] = [:]

    /** How the page closed those that it did, for its own answer. */
    private var closing: [Int: (code: Int, reason: String)] = [:]

    init(cookies: Cookies, send: @escaping (String, [String: Any]) -> Void) {
        self.cookies = cookies
        self.send = send
    }

    // ---- What the page asks for ------------------------------------------------------------

    /** Open a socket: `{ id, url, protocols }`. */
    func open(_ message: [String: Any]) {
        guard let id = message["id"] as? Int else {
            return
        }
        queue.addOperation { [self] in
            guard let address = message["url"] as? String, let url = URL(string: address),
                  ["ws", "wss"].contains(url.scheme?.lowercased() ?? "")
            else {
                fail(id, "\(message["url"] ?? "nothing") is no address of a socket.")
                return
            }

            var request = URLRequest(url: url)
            let protocols = message["protocols"] as? [String] ?? []
            if !protocols.isEmpty {
                request.setValue(protocols.joined(separator: ", "), forHTTPHeaderField: "Sec-WebSocket-Protocol")
            }
            // A socket is signed in as the app's requests are.
            if let header = cookies.header(for: url) {
                request.setValue(header, forHTTPHeaderField: "Cookie")
            }

            let socket = session.webSocketTask(with: request)
            socket.taskDescription = String(id)
            socket.maximumMessageSize = Self.largestMessage
            sockets[id] = socket
            socket.resume()
        }
    }

    /** Send a message: `{ id, data }`, with text as it is or bytes as base64. */
    func send(_ message: [String: Any]) {
        guard let id = message["id"] as? Int, let data = message["data"] as? [String: Any] else {
            return
        }
        queue.addOperation { [self] in
            let content = (data["text"] as? String).map { URLSessionWebSocketTask.Message.string($0) } ?? .data(bytes(in: data))
            // One that does not arrive ends the socket, which it says by itself.
            sockets[id]?.send(content) { _ in }
        }
    }

    /** Close a socket: `{ id, code, reason }`, both only when the page gave them. */
    func close(_ message: [String: Any]) {
        guard let id = message["id"] as? Int else {
            return
        }
        let code = message["code"] as? Int ?? 1000
        let reason = message["reason"] as? String ?? ""
        queue.addOperation { [self] in
            guard let socket = sockets[id], closing[id] == nil else {
                return
            }
            closing[id] = (code, reason)
            socket.cancel(with: URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure, reason: Data(reason.utf8))
        }
    }

    // ---- What happens to a socket ----------------------------------------------------------

    /** The number of `socket`, unless it has ended. */
    private func number(of socket: URLSessionTask) -> Int? {
        socket.taskDescription.flatMap { Int($0) }.flatMap { sockets[$0] === socket ? $0 : nil }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol chosen: String?) {
        guard let id = number(of: webSocketTask) else {
            return
        }
        tell(id, "open", ["protocol": chosen ?? "", "extensions": ""])
        listen(to: webSocketTask)
        ping(webSocketTask)
    }

    /** Wait for the next message, and for the ones after it. */
    private func listen(to socket: URLSessionWebSocketTask) {
        socket.receive { [weak self] result in
            self?.queue.addOperation {
                guard let self, let id = self.number(of: socket), case .success(let message) = result else {
                    // Its end is told by the two methods below.
                    return
                }
                switch message {
                case .string(let text): self.tell(id, "message", ["data": ["text": text]])
                case .data(let bytes): self.tell(id, "message", ["data": ["base64": bytes.base64EncodedString()]])
                @unknown default: break
                }
                self.listen(to: socket)
            }
        }
    }

    private func ping(_ socket: URLSessionWebSocketTask) {
        DispatchQueue.global().asyncAfter(deadline: .now() + Self.pingEvery) { [weak self, weak socket] in
            self?.queue.addOperation {
                guard let self, let socket, self.number(of: socket) != nil else {
                    return
                }
                socket.sendPing { _ in }
                self.ping(socket)
            }
        }
    }

    /** The server has said goodbye, or answered the page's. */
    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith code: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        if let id = number(of: webSocketTask) {
            end(id, code: code.rawValue, reason: reason.map { String(decoding: $0, as: UTF8.self) } ?? "", wasClean: true)
        }
    }

    /** The connection is gone. After a goodbye the page knows already. */
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = number(of: task) else {
            return
        }
        if let asked = closing[id] {
            end(id, code: asked.code, reason: asked.reason, wasClean: true)
        } else {
            fail(id, error?.localizedDescription ?? "the connection was lost.")
        }
    }

    // ---- To the page -----------------------------------------------------------------------

    private func fail(_ id: Int, _ message: String) {
        tell(id, "error", ["message": message])
        end(id, code: Self.lost, reason: message, wasClean: false)
    }

    private func end(_ id: Int, code: Int, reason: String, wasClean: Bool) {
        sockets[id] = nil
        closing[id] = nil
        tell(id, "close", ["code": code, "reason": reason, "wasClean": wasClean])
    }

    private func tell(_ id: Int, _ kind: String, _ values: [String: Any]) {
        send(Self.event, values.merging(["id": id, "kind": kind]) { _, own in own })
    }
}

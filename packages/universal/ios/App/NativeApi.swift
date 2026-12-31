import Foundation

/**
 * Something the iPhone can do for the page, such as share a text (`src/build/native-apis.ts` lists them). Each has its class
 * in its own folder, `apis/<name>/ios/`, beside Android's, and its line in `NativeApis`.
 */
protocol NativeApi: AnyObject {
    init(screen: AppScreen)

    /** What the page must know of this as it starts, before it can ask: what JSON can hold, or nil for nothing. */
    var state: Any? { get }

    /**
     * Do `method` with what the page gave it. Called on the main thread. Either way, `answer` must be answered once: now, or
     * later, and from any thread.
     */
    func call(_ method: String, _ value: Any?, _ answer: Answer)
}

extension NativeApi {
    var state: Any? { nil }

    /** What the page gave a method that takes several values. */
    func values(_ value: Any?) -> [String: Any] {
        value as? [String: Any] ?? [:]
    }
}

/** The answer to one call of the page's (`lynx/host/host-calls.ts`). */
struct Answer {
    fileprivate let id: Int
    fileprivate let send: ([String: Any]) -> Void

    /** It is done, with a value: a text, a number, a Bool, a dictionary or an array of them, or nil. */
    func give(_ value: Any? = nil) {
        send(["id": id, "value": value ?? NSNull()])
    }

    /** It could not be done. `name` is the error a browser would give: `NotAllowedError`. */
    func refuse(_ name: String, _ message: String) {
        send(["id": id, "error": ["name": name, "message": message]])
    }

    /** For a method that this class does not have. */
    func refuseUnknown(_ method: String) {
        refuse("NotSupportedError", "there is no \(method).")
    }
}

/** The page's calls to the iPhone's own features. Each has a number, which its answer carries back to the page. */
final class HostCalls {
    /** The event an answer goes to the page as. */
    private static let answer = "host-answer"

    private let apis: [String: NativeApi]
    private let send: (String, [String: Any]) -> Void

    init(screen: AppScreen, send: @escaping (String, [String: Any]) -> Void) {
        self.send = send
        apis = NativeApis.all.mapValues { $0.init(screen: screen) }
    }

    /** The names of the APIs this app has, for the page's start data. */
    var names: [String] {
        apis.keys.sorted()
    }

    /** What each has to say as the page starts, by its name. */
    var states: [String: Any] {
        apis.compactMapValues { $0.state }
    }

    /** Make a call: `{ id, api, method, value }`. */
    func call(_ message: [String: Any]) {
        guard let id = message["id"] as? Int else {
            return
        }
        let answer = Answer(id: id) { [send] in send(Self.answer, $0) }
        let name = message["api"] as? String ?? ""
        guard let api = apis[name] else {
            answer.refuse("NotSupportedError", "this app has no \(name).")
            return
        }
        let value = message["value"]
        api.call(message["method"] as? String ?? "", value is NSNull ? nil : value, answer)
    }
}

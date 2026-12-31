import LocalAuthentication
import UIKit

/** The iPhone's own lock: a face, a finger or the code (`apis/unlock/page.ts`). */
final class UnlockApi: NativeApi {
    private let screen: AppScreen

    /** The question the person has before them, or nil. */
    private var question: LAContext?

    /** Lies over the page while the app is left, for one that asked for that. */
    private var cover: UIView?
    private var hidesWhenAway = false

    init(screen: AppScreen) {
        self.screen = screen
        let phone = NotificationCenter.default
        phone.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.showCover() }
        phone.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.dropCover() }
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        switch method {
        case "can":
            // An iPhone that knows a face or a finger always has a code too, so this covers them all.
            answer.give(LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil))
        case "ask":
            ask(values(value)["reason"] as? String ?? "", answer)
        case "hide":
            hidesWhenAway = values(value)["hide"] as? Bool ?? false
            answer.give()
        default:
            answer.refuseUnknown("unlock.\(method)")
        }
    }

    private func ask(_ reason: String, _ answer: Answer) {
        let lock = LAContext()
        guard lock.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else {
            answer.refuse("NotSupportedError", "this iPhone has no face, finger or code set.")
            return
        }
        guard question == nil else {
            answer.refuse("InvalidStateError", "the iPhone is already asking.")
            return
        }
        question = lock
        // An empty text would end the app.
        lock.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason.isEmpty ? "Unlock" : reason) { [weak self] isTheirs, _ in
            DispatchQueue.main.async { self?.question = nil }
            answer.give(isTheirs)
        }
    }

    /** The iPhone takes a picture of an app as it is left, and shows it among the open apps. */
    private func showCover() {
        guard hidesWhenAway, cover == nil, let window = screen.controller?.view.window else {
            return
        }
        let cover = UIView(frame: window.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = screen.controller?.view.backgroundColor ?? .systemBackground
        window.addSubview(cover)
        self.cover = cover
    }

    private func dropCover() {
        cover?.removeFromSuperview()
        cover = nil
    }
}

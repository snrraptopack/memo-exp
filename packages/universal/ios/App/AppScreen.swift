import CoreLocation
import UIKit
import UserNotifications

/**
 * The app's screen, as the native APIs use it (`NativeApi`): to tell the page something it did not just ask for, to show one
 * of the iPhone's own screens over it, and to know what the person allows. Used on the main thread.
 */
final class AppScreen {
    /** The event that tells the page of something it did not just ask for (`lynx/host/host-calls.ts`). */
    private static let event = "host-event"

    /** The name under which a notification carries the page that a press on it opens. */
    static let openAt = "path"

    /** The notification whose press started the app. Its page is the first one, and it is told of no second time. */
    let openedBy: UNNotification?

    /** The app's cookies, for what is fetched for it. */
    let cookies: Cookies

    /** Fetches files for the page. */
    let files: Files

    weak var controller: UIViewController?
    private let send: (String, [String: Any]) -> Void

    /** Who wants to know each time the person has answered a question for permission. */
    private var listeners: [() -> Void] = []

    init(openedBy: UNNotification?, cookies: Cookies, send: @escaping (String, [String: Any]) -> Void) {
        self.openedBy = openedBy
        self.cookies = cookies
        files = Files(cookies: cookies)
        self.send = send
    }

    /** Tell the page something of the API called `api`. `value` is what an answer may hold. */
    func tell(_ api: String, _ value: Any? = nil) {
        send(Self.event, ["api": api, "value": value ?? NSNull()])
    }

    /** Show one of the iPhone's own screens over the page, and over whatever is there already. */
    func present(_ screen: UIViewController) {
        guard var top = controller else {
            return
        }
        while let over = top.presentedViewController, !over.isBeingDismissed {
            top = over
        }
        // An iPad hangs a list of apps and the like on something. The page does not say what was pressed, so on its middle.
        if let popover = screen.popoverPresentationController {
            popover.sourceView = top.view
            popover.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        top.present(screen, animated: true)
    }

    // ---- What the person allows ------------------------------------------------------------

    /** Hear of each time the person has answered a question for permission. */
    func onAnswered(_ listener: @escaping () -> Void) {
        listeners.append(listener)
    }

    /** The person has answered one. */
    func answered() {
        listeners.forEach { $0() }
    }

    /**
     * Whether the app may know where the iPhone is, as the web says it: `granted`, `denied`, or `prompt` while asking shows the
     * person a question. It is `denied` too while they have location turned off for the whole iPhone.
     */
    static func placeState() -> String {
        switch CLLocationManager().authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: return "granted"
        case .notDetermined: return "prompt"
        default: return "denied"
        }
    }

    /** Whether it may show notifications, likewise. `then` is called on another thread. */
    static func noticeState(_ then: @escaping (String) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .notDetermined: then("prompt")
            case .denied: then("denied")
            default: then("granted")
            }
        }
    }
}

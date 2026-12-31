import UIKit
import UserNotifications

/** Messages outside the app, which open it when pressed, for `Notification` (`apis/notification/page.ts`). */
final class NotificationApi: NSObject, NativeApi, UNUserNotificationCenterDelegate {
    /** The page's name for a notification, beside the page it opens (`AppScreen.openAt`). */
    private static let key = "key"

    private let screen: AppScreen
    private let phone = UNUserNotificationCenter.current()

    /** What the person said before, which the iPhone takes a moment to tell. */
    private let known = DispatchGroup()
    private var first = "default"

    init(screen: AppScreen) {
        self.screen = screen
        super.init()
        phone.delegate = self
        known.enter()
        Self.permission { [weak self, known] said in
            self?.first = said
            known.leave()
        }
    }

    /** The page's `Notification.permission`, as the app opens. */
    var state: Any? {
        _ = known.wait(timeout: .now() + 0.5)
        return first
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        switch method {
        case "ask":
            // It shows its question only once, and gives what the person said every other time.
            phone.requestAuthorization(options: [.alert, .sound, .badge]) { [screen] _, _ in
                Self.permission { answer.give($0) }
                DispatchQueue.main.async { screen.answered() }
            }
        case "permission":
            Self.permission { answer.give($0) }
        case "show":
            show(values(value), answer)
        case "close":
            let key = value as? String ?? ""
            phone.removePendingNotificationRequests(withIdentifiers: [key])
            phone.removeDeliveredNotifications(withIdentifiers: [key])
            answer.give()
        default:
            answer.refuseUnknown("notification.\(method)")
        }
    }

    /** As `Notification.permission` says it: `default` when the person can still be asked. */
    private static func permission(_ then: @escaping (String) -> Void) {
        AppScreen.noticeState { then($0 == "prompt" ? "default" : $0) }
    }

    private func show(_ values: [String: Any], _ answer: Answer) {
        let key = values["key"] as? String ?? ""
        let content = UNMutableNotificationContent()
        content.title = values["title"] as? String ?? ""
        content.body = values["body"] as? String ?? ""
        content.userInfo = [Self.key: key, AppScreen.openAt: values["path"] as? String ?? ""]
        content.sound = values["silent"] as? Bool == true ? nil : .default

        // One with the same name takes the place of the last, without a sound unless the page wants it again.
        phone.getDeliveredNotifications { [phone] shown in
            let isAgain = shown.contains { $0.request.identifier == key }
            if isAgain, values["renotify"] as? Bool != true {
                content.sound = nil
                content.interruptionLevel = .passive
            }
            phone.add(UNNotificationRequest(identifier: key, content: content, trigger: nil)) { error in
                if let error {
                    answer.refuse("NotAllowedError", error.localizedDescription)
                } else {
                    answer.give()
                }
            }
        }
    }

    // ---- What the iPhone tells -------------------------------------------------------------

    /** It keeps one to itself while the app is in front, unless the app says otherwise. Android and a browser show it. */
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler show: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        show([.banner, .list, .sound])
    }

    /** The person pressed one. */
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler done: @escaping () -> Void
    ) {
        let pressed = response.notification
        let isTheFirst = pressed.request.identifier == screen.openedBy?.request.identifier && pressed.date == screen.openedBy?.date
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier, !isTheFirst {
            let about = pressed.request.content.userInfo
            screen.tell("notification", [
                "key": about[Self.key] as? String ?? pressed.request.identifier,
                "path": about[AppScreen.openAt] as? String ?? "",
            ])
        }
        done()
    }
}

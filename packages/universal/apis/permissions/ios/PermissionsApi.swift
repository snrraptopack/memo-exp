import UIKit

/** What the person allows the app, without asking them, for `navigator.permissions` (`apis/permissions/page.ts`). */
final class PermissionsApi: NativeApi {
    private let screen: AppScreen

    init(screen: AppScreen) {
        self.screen = screen
        // The page asks again after those it follows.
        screen.onAnswered { [weak screen] in screen?.tell("permissions") }
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        switch method {
        case "state":
            tellState(of: value as? String ?? "", answer)
        case "settings":
            if let settings = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(settings)
            }
            answer.give()
        default:
            answer.refuseUnknown("permissions.\(method)")
        }
    }

    /** `name` is the web's. */
    private func tellState(of name: String, _ answer: Answer) {
        switch name {
        case "geolocation":
            answer.give(screen.placeState())
        case "notifications":
            AppScreen.noticeState { answer.give($0) }
        default:
            // The clipboard and the app's own files, which the person is asked nothing for before.
            answer.give("granted")
        }
    }
}

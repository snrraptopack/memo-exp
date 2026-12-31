import UIKit

/** Keeps the screen on, for `navigator.wakeLock` (`apis/wakelock/page.ts`). */
final class WakelockApi: NativeApi {
    init(screen: AppScreen) {}

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        UIApplication.shared.isIdleTimerDisabled = value as? Bool ?? false
        answer.give()
    }
}

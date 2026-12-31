import UIKit

/** How full the iPhone is and whether it charges, for `navigator.getBattery` (`apis/battery/page.ts`). */
final class BatteryApi: NativeApi {
    private let screen: AppScreen

    /** Whether the page has asked, and hears of each change since. */
    private var isFollowing = false

    init(screen: AppScreen) {
        self.screen = screen
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        if !isFollowing {
            isFollowing = true
            UIDevice.current.isBatteryMonitoringEnabled = true
            for change in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
                NotificationCenter.default.addObserver(forName: change, object: nil, queue: .main) { [weak self] _ in
                    self?.screen.tell("battery", Self.now())
                }
            }
        }
        answer.give(Self.now())
    }

    private static func now() -> [String: Any] {
        let device = UIDevice.current
        // The simulator has none. The web says of a device without one that it is full and charges.
        guard device.batteryState != .unknown, device.batteryLevel >= 0 else {
            return ["level": 1.0, "charging": true, "untilFull": 0.0]
        }
        // An iPhone tells no app how long it takes.
        return [
            "level": (Double(device.batteryLevel) * 100).rounded() / 100,
            "charging": device.batteryState != .unplugged,
            "untilFull": device.batteryState == .full ? 0.0 : -1.0,
        ]
    }
}

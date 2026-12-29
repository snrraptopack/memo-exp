import Network
import UIKit

/** How things are with the phone, as the page is told (`lynx/window/host-news.ts`, `DeviceState`). */
final class Device {
    /** Called when any of it has changed, on the main thread, but for the look, which the screen tells of itself. */
    var onChange: () -> Void = {}

    var isDark = false
    private var isOnline = true
    private var isVisible = true
    private let network = NWPathMonitor()

    init() {
        network.pathUpdateHandler = { [weak self] path in
            let isOnline = path.status == .satisfied
            DispatchQueue.main.async { self?.change { $0.isOnline = isOnline } }
        }
        network.start(queue: DispatchQueue(label: "dev.auwla.network"))

        listen(UIApplication.willEnterForegroundNotification) { $0.isVisible = true }
        listen(UIApplication.didEnterBackgroundNotification) { $0.isVisible = false }
        listen(UIAccessibility.reduceMotionStatusDidChangeNotification) { $0.reducesMotion = UIAccessibility.isReduceMotionEnabled }
    }

    private var reducesMotion = UIAccessibility.isReduceMotionEnabled

    deinit {
        network.cancel()
    }

    var state: [String: Any] {
        [
            "online": isOnline,
            "visible": isVisible,
            "dark": isDark,
            "reducedMotion": reducesMotion,
            "languages": Locale.preferredLanguages,
        ]
    }

    private func listen(_ name: Notification.Name, _ update: @escaping (Device) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            self?.change(update)
        }
    }

    /** Tell of a change, and not of what stayed as it was. */
    private func change(_ update: (Device) -> Void) {
        let before = state as NSDictionary
        update(self)
        if !before.isEqual(to: state) {
            onChange()
        }
    }
}

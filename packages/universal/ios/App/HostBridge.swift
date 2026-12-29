import Foundation
import Lynx

/**
 * The page's bridge to this app: `NativeModules.AuwlaHost.send(channel, message)`, which the page's background thread
 * calls (`lynx/host/bridge.ts`). Lynx makes it itself, for each page, with the screen it was registered with.
 */
@objc(AuwlaHostBridge)
final class HostBridge: NSObject, LynxModule {
    static var name: String { "AuwlaHost" }

    static var methodLookup: [String: String] { ["send": NSStringFromSelector(#selector(send(_:message:)))] }

    private weak var screen: PageScreen?

    override init() {
        super.init()
    }

    @objc(initWithParam:)
    init(param: Any) {
        screen = param as? PageScreen
        super.init()
    }

    /** One message from the page. It comes on the background thread, and the screen is the main thread's. */
    @objc
    func send(_ channel: String, message: NSDictionary) {
        let values = message as? [String: Any] ?? [:]
        DispatchQueue.main.async { [weak screen] in
            screen?.take(channel, values)
        }
    }
}

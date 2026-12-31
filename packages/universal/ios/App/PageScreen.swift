import Lynx
import UIKit
import UserNotifications

/**
 * The screen the page runs in. It is to the page what `MainActivity.java` is on Android: it gives the page its start data
 * (`lynx/page.ts`, `StartData`), tells it what changes on the phone, and does what the page asks.
 */
final class PageScreen: UIViewController, LynxViewLifecycle {
    /** The app's page and colors, as `bundle.ts` put them in. */
    private let settings = AppSettings.read()
    private let savedValues = SavedValues()
    private let device = Device()
    private let cookies = Cookies()
    private let keyboard = Keyboard()
    private lazy var network = PageNetwork(cookies: cookies) { [weak self] in self?.tell($0, $1) }
    private lazy var sockets = PageSockets(cookies: cookies) { [weak self] in self?.tell($0, $1) }

    /** The iPhone's own features, for the page (`apis/`). */
    private let screen: AppScreen
    private let calls: HostCalls

    /** The page, once the screen has its size. */
    private var page: LynxView?

    /** What the page was last told that the phone draws over at its edges. */
    private var safeArea = UIEdgeInsets.zero

    /** The size the page was last laid out for. */
    private var pageSize = CGSize.zero

    /** The color the page gave its surroundings: `#rrggbb`, or `dark` or `light` for the app's own of that look. */
    private var themeColor: String?

    /** The color behind the page and the phone's bars. */
    private var background = UIColor.white

    /**
     * How many requests the page was sent. Each carries its number, so two alike are two changes of the page's data.
     */
    private var requests = 0

    /** `opened` is the notification whose press started the app, if one did. */
    init(opened: UNNotification?) {
        // Both are made before the screen is there to be told by.
        let way = Way()
        screen = AppScreen(openedBy: opened, cookies: cookies) { way.tell($0, $1) }
        calls = HostCalls(screen: screen) { way.tell($0, $1) }
        super.init(nibName: nil, bundle: nil)
        screen.controller = self
        way.to = self
    }

    required init?(coder: NSCoder) {
        fatalError("Auwla: the screen is made in code.")
    }

    /** From what the screen is made of to the page. */
    private final class Way {
        weak var to: PageScreen?

        func tell(_ event: String, _ values: [String: Any]) {
            to?.tell(event, values)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        showBackground()
        device.onChange = { [weak self] in self?.tellDevice() }
        cookies.onChange = { [weak self] readable, written in
            self?.tell("cookies", ["cookies": readable, "written": written])
        }
        MediaCookies.ask(for: cookies.header(for:))
        keyboard.onChange = { [weak self] in self?.placePage() }
    }

    // ---- The page's size and its edges -----------------------------------------------------

    /** The screen has its size, or another, as when the phone is turned. */
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        placePage()
    }

    /** Give the page all of the screen but what the keyboard covers, and the bars unless it goes behind them. */
    private func placePage() {
        guard view.window != nil, view.bounds.width > 0 else {
            return
        }

        // A page that does not go behind the bars stands between them, and has nothing at its edges to keep clear of.
        var covered = settings.edgeToEdge ? view.safeAreaInsets : .zero
        let whole = settings.edgeToEdge ? view.bounds : view.bounds.inset(by: view.safeAreaInsets)
        var frame = whole
        let typing = keyboard.height(over: view)
        if typing > 0 {
            // It covers the bar at the bottom, too, so nothing else is over that end of the page.
            covered.bottom = 0
            frame.size.height = max(0, view.bounds.maxY - typing - frame.minY)
        }
        guard let page else {
            safeArea = covered
            pageSize = frame.size
            open(in: frame)
            return
        }

        page.frame = frame
        if frame.size != pageSize {
            pageSize = frame.size
            // A keyboard changes neither `100vh` nor what `@media` asks for, as in a browser.
            page.updateScreenMetrics(withWidth: whole.width, height: whole.height)
            page.preferredLayoutWidth = frame.width
            page.preferredLayoutHeight = frame.height
            page.triggerLayout()
        }
        if covered != safeArea {
            safeArea = covered
            ask(["safeArea": inPagePixels(covered)])
        }
    }

    private func open(in frame: CGRect) {
        device.isDark = traitCollection.userInterfaceStyle == .dark
        let page = LynxView { builder in
            let config = LynxConfig(provider: nil)
            config.register(HostBridge.self, param: self)
            Elements.add(to: config)
            builder.config = config
            builder.screenSize = frame.size
            builder.fontScale = 1
            // For `@media (prefers-color-scheme: dark)`, which the engine answers itself.
            builder.colorScheme = self.device.isDark ? .dark : .light
        }
        page.frame = frame
        page.layoutWidthMode = .exact
        page.layoutHeightMode = .exact
        page.preferredLayoutWidth = frame.width
        page.preferredLayoutHeight = frame.height
        page.backgroundColor = .clear
        page.addLifecycleClient(self)
        page.addGestureRecognizer(TouchAction(target: nil, action: nil))
        view.addSubview(page)
        self.page = page
        keyboard.follow(page)
        NSLog("Auwla: the page starts, for the %@ look.", device.isDark ? "dark" : "light")
        page.loadTemplate(settings.bundle, withURL: "app.bundle", initData: LynxTemplateData(json: startData()))
        #if DEBUG
        Boxes.writeSoon(of: page)
        #endif
    }

    private func startData() -> String {
        json([
            "storage": savedValues.all,
            "cookies": cookies.readable(),
            // This app makes the page's requests and opens its sockets.
            "network": "host",
            "sockets": "host",
            "apis": calls.names,
            "apiStates": calls.states,
            "openAt": screen.openedBy?.request.content.userInfo[AppScreen.openAt] as? String ?? "",
            "device": device.state,
            "pageMotion": true,
            "safeArea": inPagePixels(safeArea),
        ])
    }

    /** The edges' sizes. A point of the iPhone is a pixel of the page. */
    private func inPagePixels(_ edges: UIEdgeInsets) -> [String: Any] {
        ["top": edges.top, "right": edges.right, "bottom": edges.bottom, "left": edges.left]
    }

    // ---- The phone tells the page ----------------------------------------------------------

    /** Hand the page's main thread `request` (`lynx/page.ts`, `HostRequest`). */
    private func ask(_ request: [String: Any]) {
        requests += 1
        page?.updateData(with: json(request.merging(["request": requests]) { own, _ in own }))
    }

    /** Send the page's background thread `event` with its values, from any thread and in their order. */
    private func tell(_ event: String, _ values: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            self?.page?.sendGlobalEvent(event, withParams: [values])
        }
    }

    private func tellDevice() {
        ask(["device": device.state])
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        showBackground()
        let isDark = traitCollection.userInterfaceStyle == .dark
        guard let page, isDark != device.isDark else {
            return
        }
        device.isDark = isDark
        // The style sheets first, so an app that hears of it sees them already changed.
        page.update(isDark ? .dark : .light)
        tellDevice()
    }

    // ---- The page asks the host ------------------------------------------------------------

    /** One message of the page's: what it is about, and its values (`HostBridge`). */
    func take(_ channel: String, _ message: [String: Any]) {
        switch channel {
        case "storage-change":
            // Without a text for a key the app removed.
            if let key = message["key"] as? String {
                savedValues.save(message["text"] as? String, for: key)
            }

        case "cookie-write":
            cookies.write(
                message["text"] as? String ?? "",
                at: message["url"] as? String ?? "",
                number: message["number"] as? Int ?? 0
            )

        case "network-request":
            network.start(message)

        case "network-abort":
            if let id = message["id"] as? Int {
                network.abort(id)
            }

        case "socket-open":
            sockets.open(message)

        case "socket-send":
            sockets.send(message)

        case "socket-close":
            sockets.close(message)

        case "host-call":
            calls.call(message)

        case "theme-color":
            themeColor = message["color"] as? String
            showBackground()

        case "open-link":
            openLink(message["url"] as? String ?? "")

        case "page-note":
            NSLog("Auwla: %@", message["text"] as? String ?? "")

        case "window-title", "window-menu", "leave", "page-history":
            // An iPhone's app has no title bar and no menu bar, and is not left by the app itself.
            break

        default:
            NSLog("Auwla: the page sent \"%@\", which this app does not know.", channel)
        }
    }

    /** What a link may open outside the app: nothing that reaches into other apps in ways the person did not ask for. */
    private static let linkSchemes: Set<String> = ["http", "https", "mailto", "tel", "sms"]

    private func openLink(_ address: String) {
        if let url = URL(string: address), Self.linkSchemes.contains(url.scheme?.lowercased() ?? "") {
            UIApplication.shared.open(url)
        }
    }

    // ---- What is behind the page -----------------------------------------------------------

    private func showBackground() {
        let isDark = themeColor == "dark" || (themeColor != "light" && traitCollection.userInterfaceStyle == .dark)
        let own = themeColor.flatMap { UIColor(hex: $0) }
        background = own ?? UIColor(hex: isDark ? settings.background.dark : settings.background.light) ?? .white
        view.backgroundColor = background
        setNeedsStatusBarAppearanceUpdate()
    }

    /** The clock is light on a dark ground, and dark on a light one. */
    override var preferredStatusBarStyle: UIStatusBarStyle {
        background.isDark ? .lightContent : .darkContent
    }

    // ---- What Lynx says --------------------------------------------------------------------

    func lynxViewDidFirstScreen(_ view: LynxView!) {
        NSLog("Auwla: the page is on the screen.")
    }

    func lynxView(_ view: LynxView!, didRecieveError error: Error!) {
        NSLog("Auwla: %@", String(describing: error))
    }
}

/** `value` as the text the page is given. */
private func json(_ value: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: value) else {
        return "{}"
    }
    return String(decoding: data, as: UTF8.self)
}

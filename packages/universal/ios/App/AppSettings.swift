import UIKit

/** What `bundle.ts` put in the app: the page, and what `native.config.ts` says of it. */
struct AppSettings: Decodable {
    struct Background: Decodable {
        let light: String
        let dark: String
    }

    /** The colors behind the page, as `#rrggbb`. */
    let background: Background

    /** Whether the page goes behind the phone's bars. */
    let edgeToEdge: Bool

    /** The app's page, as Lynx reads it. */
    var bundle: Data { Self.file("app.bundle") }

    static func read() -> AppSettings {
        do {
            return try JSONDecoder().decode(AppSettings.self, from: file("app.json"))
        } catch {
            fatalError("Auwla: app.json cannot be read: \(error)")
        }
    }

    private static func file(_ name: String) -> Data {
        let url = Bundle.main.bundleURL.appendingPathComponent("Page/\(name)")
        guard let data = try? Data(contentsOf: url) else {
            fatalError("Auwla: the app has no \(name). `bundle.ts` puts it in.")
        }
        return data
    }
}

extension UIColor {
    /** A color as `#rrggbb`. */
    convenience init?(hex: String) {
        guard hex.count == 7, hex.hasPrefix("#"), let number = UInt32(hex.dropFirst(), radix: 16) else {
            return nil
        }
        let part = { (shift: UInt32) in CGFloat((number >> shift) & 0xFF) / 255 }
        self.init(red: part(16), green: part(8), blue: part(0), alpha: 1)
    }

    /** Whether light words read better on it than dark ones. */
    var isDark: Bool {
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        getRed(&red, green: &green, blue: &blue, alpha: nil)
        return 0.299 * red + 0.587 * green + 0.114 * blue < 0.5
    }
}

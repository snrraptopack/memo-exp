import Foundation
import JavaScriptCore

/**
 * The person's languages, for the page's `Intl` and `toLocaleString` (`apis/locales/page.ts`): how each writes dates and
 * numbers, and where the iPhone's clock is.
 *
 * The iPhone's own JavaScript has all of `Intl`, which Lynx's has not. So the script that reads a language for the desktop
 * reads it here too (`apis/locales/locale-data.js`).
 */
final class LocalesApi: NativeApi {
    /** A person may list many languages. An app shows the first it can. */
    private static let mostLanguages = 3

    /** Where what was read last is kept, as reading it takes a moment the app should not start with. */
    private static let saved = "auwla-locales"
    private static let savedFor = "auwla-locales-for"

    /** The languages, once they are read beside the rest of the app's start. The page asks when the screen is laid out. */
    private let reading = DispatchGroup()
    private var languages: Any = [Any]()

    init(screen: AppScreen) {
        DispatchQueue.global(qos: .userInitiated).async(group: reading) { [self] in
            languages = Self.read()
        }
    }

    var state: Any? {
        reading.wait()
        guard var languages = languages as? [[String: Any]], !languages.isEmpty else {
            // The page then writes in the languages it carries.
            return nil
        }
        // The iPhone has a setting of its own for 24 hours, which goes before what a language does.
        let hours = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current) ?? "H"
        for index in languages.indices {
            languages[index]["hour12"] = hours.contains("a")
        }
        return ["languages": languages, "timeZone": TimeZone.current.identifier]
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        answer.refuseUnknown("locales.\(method)")
    }

    private static func read() -> Any {
        let kept = UserDefaults.standard
        let tags = Array(Locale.preferredLanguages.prefix(mostLanguages))
        guard let file = Bundle.main.url(forResource: "locale-data", withExtension: "js"),
              let script = try? String(contentsOf: file, encoding: .utf8)
        else {
            NSLog("Auwla: the app has no locale-data.js.")
            return [Any]()
        }
        // They change with the languages, with iOS, and with what is read of each. Not with each update of the app.
        let readFor = "\(tags) \(ProcessInfo.processInfo.operatingSystemVersionString) \(script.utf8.count)"
        if kept.string(forKey: savedFor) == readFor, let text = kept.string(forKey: saved), let languages = parse(text) {
            return languages
        }

        let engine = JSContext()!
        engine.exceptionHandler = { _, error in
            NSLog("Auwla: the languages could not be read: %@", error?.toString() ?? "")
        }
        // It is a module, and this runs plain scripts. `at` came with iOS 15.4.
        engine.evaluateScript("Array.prototype.at ??= function (index) { return this[index < 0 ? this.length + index : index]; };")
        engine.evaluateScript(script.replacingOccurrences(of: "export function", with: "function"))
        engine.setObject(tags, forKeyedSubscript: "tags" as NSString)
        guard let text = engine.evaluateScript("JSON.stringify(localeData([...tags]))"), text.isString,
              let words = text.toString(), let languages = parse(words)
        else {
            return [Any]()
        }
        kept.set(words, forKey: saved)
        kept.set(readFor, forKey: savedFor)
        return languages
    }

    private static func parse(_ text: String) -> Any? {
        try? JSONSerialization.jsonObject(with: Data(text.utf8))
    }
}

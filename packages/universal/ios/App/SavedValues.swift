import Foundation

/** The page's saved values (`localStorage`), in a file of the app's own. The page has them all from its start. */
final class SavedValues {
    private(set) var all: [String: String]
    private let file: URL

    /** One at a time and in order, away from the screen. */
    private let writing = DispatchQueue(label: "dev.auwla.saved-values")

    init() {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        file = folder.appendingPathComponent("storage.json")
        let saved = try? JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))
        all = saved ?? [:]
    }

    /** Save `text` for `key`, or forget the key when there is none. */
    func save(_ text: String?, for key: String) {
        all[key] = text
        let values = all
        writing.async { [file] in
            do {
                // Atomically: an app that is stopped meanwhile keeps the values it had.
                try JSONEncoder().encode(values).write(to: file, options: .atomic)
            } catch {
                NSLog("Auwla: the saved values cannot be written: %@", String(describing: error))
            }
        }
    }
}

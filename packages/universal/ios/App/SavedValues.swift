/** The page's saved values (`localStorage`), in a file of the app's own. The page has them all from its start. */
final class SavedValues {
    private(set) var all: [String: String]
    private let file = AppFile("storage.json")

    init() {
        all = file.read([String: String].self) ?? [:]
    }

    /** Save `text` for `key`, or forget the key when there is none. */
    func save(_ text: String?, for key: String) {
        all[key] = text
        file.write(all)
    }
}

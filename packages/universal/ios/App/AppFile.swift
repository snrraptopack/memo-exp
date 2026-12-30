import Foundation

/** A file of the app's own, with values in it as JSON. Nobody else sees it, and it goes when the app is removed. */
final class AppFile {
    private let url: URL

    /** One at a time and in order, away from the screen. */
    private let writing: DispatchQueue

    init(_ name: String) {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        url = folder.appendingPathComponent(name)
        writing = DispatchQueue(label: "dev.auwla.\(name)")
    }

    /** What is in it. None before anything was written, or when it cannot be read. */
    func read<Values: Decodable>(_ type: Values.Type) -> Values? {
        try? JSONDecoder().decode(type, from: Data(contentsOf: url))
    }

    /** Have `values` in it, in the place of what was there. */
    func write<Values: Encodable>(_ values: Values) {
        writing.async { [url] in
            do {
                // Atomically: an app that is stopped meanwhile keeps the values it had.
                try JSONEncoder().encode(values).write(to: url, options: .atomic)
            } catch {
                NSLog("Auwla: %@ cannot be written: %@", url.lastPathComponent, String(describing: error))
            }
        }
    }
}

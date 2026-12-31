import Foundation

/**
 * Where the files the person picked are kept while the app runs (`apis/files/ios/FilesApi.swift`). The page knows each by its
 * number. A request that sends one takes its bytes from here (`PageNetwork`), and an element that shows one gets its address,
 * so neither needs the bytes to go through the page's script.
 *
 * They are among the app's caches, which the iPhone may empty by itself when it is short of room.
 */
enum PickedFiles {
    private static let lock = NSLock()
    private static var last = 0

    /** Its folder, without the files from the last time the app ran. */
    private static let folder: URL = {
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("picked")
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    /** The number of a new file, for whoever is about to write it. */
    static func add() -> Int {
        lock.lock()
        defer { lock.unlock() }
        last += 1
        return last
    }

    /** Where file `number` is, whether it is there or not. */
    static func url(_ number: Int) -> URL {
        folder.appendingPathComponent(String(number))
    }

    /** The bytes `from` up to `to` of file `number`. */
    static func bytes(of number: Int, from: Int, to: Int) throws -> Data {
        let file = try FileHandle(forReadingFrom: url(number))
        defer { try? file.close() }
        try file.seek(toOffset: UInt64(from))
        let bytes = try file.read(upToCount: to - from) ?? Data()
        guard bytes.count == to - from else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return bytes
    }
}

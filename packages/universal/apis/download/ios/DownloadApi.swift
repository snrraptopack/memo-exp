import UIKit
import UniformTypeIdentifiers

/**
 * Files the page has the person keep: a link with `download` (`apis/download/page.ts`). An iPhone has no folder that any app
 * may write to, so the person says where it goes, as on the desktop.
 */
final class DownloadApi: NSObject, NativeApi, UIDocumentPickerDelegate {
    private struct Refused: LocalizedError {
        let errorDescription: String?
    }

    private let screen: AppScreen

    /** The files that the person is being asked about, which are theirs or nobody's afterwards. */
    private var asked: [ObjectIdentifier: (file: URL, answer: Answer)] = [:]

    init(screen: AppScreen) {
        self.screen = screen
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let address = values(value)["address"] as? String ?? ""
        let name = values(value)["name"] as? String ?? ""
        if address.hasPrefix("data:") {
            guard let (bytes, type) = Self.parts(of: address) else {
                answer.refuse("NotReadableError", "its address is not complete.")
                return
            }
            offer(named: Self.name(name, orElse: "download", type), answer) { try bytes.write(to: $0) }
            return
        }
        guard let url = URL(string: address) else {
            answer.refuse("NotReadableError", "\(address) is no web address.")
            return
        }
        fetch(url, name, answer)
    }

    /** From the app's server, with the app's cookies. */
    private func fetch(_ url: URL, _ name: String, _ answer: Answer) {
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        request.setValue(screen.cookies.header(for: url), forHTTPHeaderField: "Cookie")
        URLSession.shared.downloadTask(with: request) { [weak self] file, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard let file, status < 400 else {
                answer.refuse("NotReadableError", error?.localizedDescription ?? "the server answered \(status).")
                return
            }
            // The iPhone takes this one away as soon as this returns.
            let kept = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            do {
                try FileManager.default.moveItem(at: file, to: kept)
            } catch {
                answer.refuse("NotReadableError", error.localizedDescription)
                return
            }
            let named = Self.name(name, orElse: response?.suggestedFilename ?? "download", response?.mimeType ?? "")
            DispatchQueue.main.async {
                self?.offer(named: named, answer) { try FileManager.default.moveItem(at: kept, to: $0) }
            }
        }.resume()
    }

    /** Have the person say where the file goes, which `write` puts in a place of its own first. */
    private func offer(named name: String, _ answer: Answer, _ write: (URL) throws -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let file = folder.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try write(file)
        } catch {
            answer.refuse("NotReadableError", error.localizedDescription)
            return
        }
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        asked[ObjectIdentifier(picker)] = (file, answer)
        screen.present(picker)
    }

    func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt files: [URL]) {
        end(picker)
    }

    /** They want it nowhere, which is no mistake of the page's. */
    func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) {
        end(picker)
    }

    private func end(_ picker: UIDocumentPickerViewController) {
        guard let (file, answer) = asked.removeValue(forKey: ObjectIdentifier(picker)) else {
            return
        }
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        answer.give()
    }

    /** `data:image/png;base64,…`, or with the text itself: `data:text/plain,Hello%20there`. */
    private static func parts(of address: String) -> (Data, String)? {
        guard let comma = address.firstIndex(of: ",") else {
            return nil
        }
        let head = address[..<comma].dropFirst("data:".count)
        let data = String(address[address.index(after: comma)...])
        let type = head.split(separator: ";", omittingEmptySubsequences: false).first.map(String.init) ?? ""
        let bytes = head.hasSuffix(";base64")
            ? Data(base64Encoded: data.removingPercentEncoding ?? data, options: .ignoreUnknownCharacters)
            : (data.removingPercentEncoding ?? data).data(using: .utf8)
        return bytes.map { ($0, type) }
    }

    /** The name the link gives, or `other`, with the ending that its type has. */
    private static func name(_ given: String, orElse other: String, _ type: String) -> String {
        // A name must not lead to another folder.
        let name = String((given.isEmpty ? other : given).map { "<>:\"/\\|?*".contains($0) || $0.isNewline ? "_" : $0 })
        guard !name.dropFirst().contains("."), let ending = UTType(mimeType: type)?.preferredFilenameExtension else {
            return name
        }
        return "\(name).\(ending)"
    }
}

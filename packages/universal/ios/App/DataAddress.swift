import Foundation

/** An address that holds its file itself. */
enum DataAddress {
    /** The bytes and the type in `data:image/png;base64,…`, or with the text itself: `data:text/plain,Hello%20there`. */
    static func parts(of address: String) -> (Data, String)? {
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
}

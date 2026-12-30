import Foundation

/**
 * A cookie, and the rules browsers follow for one (RFC 6265, section 5): what a `Set-Cookie` text says, and which addresses
 * it goes to. They are those of `desktop/cookie-rules.js`, which the page has too, so that all agree.
 *
 * Not the iPhone's own `HTTPCookie`: it cuts a value at a comma, which a browser does not.
 *
 * Its properties are named as the page reads them (`desktop/cookie-rules.d.ts`).
 */
struct Cookie: Codable {
    let name: String
    let value: String
    private(set) var domain: String
    /** It named no `Domain`: it goes to that very host, and to none under it. */
    private(set) var ownHostOnly = true
    private(set) var path: String
    private(set) var secure = false
    /** Hidden from the page's scripts. */
    private(set) var httpOnly = false
    /** When it is over, in milliseconds. None for one that lasts until the app is closed. */
    private(set) var expires: Double?

    /** The cookie that `text`, one `Set-Cookie`, sets. None when the server at `from` may not set it. */
    init?(_ text: String, from: CookieAddress) {
        let parts = text.components(separatedBy: ";")
        guard let named = Self.pair(parts[0]), let given = named.value, !named.name.isEmpty else {
            return nil
        }
        name = named.name
        value = given
        domain = from.host
        path = from.folder

        var maxAge: Double?
        for part in parts.dropFirst() {
            guard let attribute = Self.pair(part) else {
                continue
            }
            let said = attribute.value ?? ""
            switch attribute.name.lowercased() {
            case "domain":
                let named = (said.hasPrefix(".") ? String(said.dropFirst()) : said).lowercased()
                if named.isEmpty {
                    break
                }
                // A server may name itself or a domain it is under, but not a whole ending such as `com`.
                guard named == from.host || (named.contains(".") && from.isUnder(named)) else {
                    return nil
                }
                domain = named
                ownHostOnly = false
            case "path":
                if said.hasPrefix("/") {
                    path = said
                }
            case "secure":
                secure = true
            case "httponly":
                httpOnly = true
            case "max-age":
                if said.range(of: "^-?[0-9]+$", options: .regularExpression) != nil {
                    maxAge = Double(said)
                }
            case "expires":
                expires = Self.time(said) ?? expires
            default:
                // `SameSite` is about other sites' pages, and an app shows no page but its own.
                break
            }
        }
        // `Max-Age` wins over `Expires`.
        if let maxAge {
            expires = maxAge <= 0 ? 0 : Self.now + maxAge * 1000
        }
    }

    /** All of them, also the time that is not there: the page asks whether it is null. */
    func encode(to encoder: Encoder) throws {
        var all = encoder.container(keyedBy: CodingKeys.self)
        try all.encode(name, forKey: .name)
        try all.encode(value, forKey: .value)
        try all.encode(domain, forKey: .domain)
        try all.encode(ownHostOnly, forKey: .ownHostOnly)
        try all.encode(path, forKey: .path)
        try all.encode(secure, forKey: .secure)
        try all.encode(httpOnly, forKey: .httpOnly)
        try all.encode(expires, forKey: .expires)
    }

    /** Whether it is over, which is also how one is removed. */
    var isOver: Bool {
        expires.map { $0 <= Self.now } ?? false
    }

    /** Whether it takes the place of `other`, or `other` its. */
    func isSame(as other: Cookie) -> Bool {
        name == other.name && domain == other.domain && path == other.path
    }

    /** Whether it goes with a request to `address`. */
    func goes(to address: CookieAddress) -> Bool {
        let isItsHost = address.host == domain || (!ownHostOnly && address.isUnder(domain))
        let isItsPath = address.path == path || address.path.hasPrefix(path.hasSuffix("/") ? path : path + "/")
        return isItsHost && isItsPath && (!secure || address.isSafe)
    }

    // ---- Reading the text ------------------------------------------------------------------

    private static var now: Double {
        Date().timeIntervalSince1970 * 1000
    }

    /** `name=value`, without the spaces around either. The value is none where there is no `=`. */
    private static func pair(_ text: String) -> (name: String, value: String?)? {
        let halves = text.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        guard let first = halves.first else {
            return nil
        }
        return (
            name: first.trimmingCharacters(in: .whitespaces),
            value: halves.count > 1 ? halves[1].trimmingCharacters(in: .whitespaces) : nil
        )
    }

    private static let months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

    /**
     * The time that a cookie's date says, in milliseconds. Servers write it in several ways, `Thu, 01 Jan 1970 00:00:00 GMT`
     * and `Thursday, 01-Jan-70 00:00:00 GMT` among them, so it is read by its words in any order, as the rules have it.
     */
    private static func time(_ text: String) -> Double? {
        var date = DateComponents()
        for word in text.components(separatedBy: CharacterSet(charactersIn: " ,-")) {
            let clock = word.components(separatedBy: ":").compactMap { Int($0) }
            if clock.count == 3, date.hour == nil {
                date.hour = clock[0]
                date.minute = clock[1]
                date.second = clock[2]
            } else if let number = Int(word), number >= 0 {
                if date.day == nil, word.count <= 2 {
                    date.day = number
                } else if date.year == nil {
                    // `70` to `99` are of the last century.
                    date.year = number < 70 ? 2000 + number : number < 100 ? 1900 + number : number
                }
            } else if date.month == nil, let month = months.firstIndex(of: String(word.lowercased().prefix(3))) {
                date.month = month + 1
            }
        }
        guard date.day != nil, date.month != nil, date.year != nil, date.hour != nil else {
            return nil
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? calendar.timeZone
        return calendar.date(from: date).map { $0.timeIntervalSince1970 * 1000 }
    }
}

/** What the rules for cookies read of an address, as a page's `URL` has it. */
struct CookieAddress {
    let host: String
    let path: String

    /** HTTPS, or this very device, which browsers trust as much: a server being developed on the Mac. */
    let isSafe: Bool

    init?(_ url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: true), let host = parts.host?.lowercased() else {
            return nil
        }
        // An address with colons is in brackets, as in the page's `URL`. Some versions of iOS leave them out.
        self.host = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        path = parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath
        isSafe = ["https", "wss"].contains(parts.scheme?.lowercased() ?? "")
            || ["localhost", "127.0.0.1", "[::1]"].contains(self.host)
    }

    /** Whether its host is under `domain`: `api.example.com` is under `example.com`. A numeric address is under none. */
    func isUnder(_ domain: String) -> Bool {
        host.hasSuffix(".\(domain)")
            && !host.hasPrefix("[")
            && host.range(of: "^[0-9.]+$", options: .regularExpression) == nil
    }

    /** The path a cookie without one gets: the folder of the page that set it. */
    var folder: String {
        guard let end = path.lastIndex(of: "/"), end > path.startIndex else {
            return "/"
        }
        return String(path[..<end])
    }
}

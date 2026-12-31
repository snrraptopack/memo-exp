import Foundation

/**
 * Files that the app itself fetches for the page, with the app's cookies: what a link downloads, and a picture for a canvas.
 * Each server gets its own cookies, also the one that a request is sent on to. What such an answer sets is not kept.
 */
final class Files: NSObject, URLSessionTaskDelegate {
    struct Refused: LocalizedError {
        let errorDescription: String?
    }

    private let cookies: Cookies

    private lazy var session: URLSession = {
        let settings = URLSessionConfiguration.default
        settings.httpCookieStorage = nil
        settings.httpShouldSetCookies = false
        return URLSession(configuration: settings, delegate: self, delegateQueue: nil)
    }()

    init(cookies: Cookies) {
        self.cookies = cookies
    }

    /** What is at `url`. `then` is called on another thread. */
    func data(at url: URL, _ then: @escaping (Result<Data, Error>) -> Void) {
        session.dataTask(with: request(to: url)) { data, response, error in
            then(Self.result(data, response, error))
        }.resume()
    }

    /** The same as a file, which is gone once `then` returns, and with what its server says of it. */
    func file(at url: URL, _ then: @escaping (Result<(file: URL, response: URLResponse?), Error>) -> Void) {
        session.downloadTask(with: request(to: url)) { file, response, error in
            then(Self.result(file, response, error).map { (file: $0, response: response) })
        }.resume()
    }

    private static func result<Got>(_ got: Got?, _ response: URLResponse?, _ error: Error?) -> Result<Got, Error> {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard let got, status < 400 else {
            return .failure(error ?? Refused(errorDescription: "the server answered \(status)."))
        }
        return .success(got)
    }

    private func request(to url: URL) -> URLRequest {
        withCookies(URLRequest(url: url))
    }

    private func withCookies(_ request: URLRequest) -> URLRequest {
        var request = request
        request.httpShouldHandleCookies = false
        request.setValue(request.url.flatMap(cookies.header(for:)), forHTTPHeaderField: "Cookie")
        return request
    }

    /** The iPhone hands the headers of a request on to wherever its server sends it. */
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(withCookies(request))
    }
}

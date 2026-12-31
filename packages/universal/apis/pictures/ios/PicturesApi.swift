import Foundation

/**
 * Pictures for a `<canvas>`, and for an `Image` that is on no page (`elements/canvas/pictures.ts`). They are fetched here and
 * kept in `PictureStore`, where a canvas finds them by their names. The page only gets their size.
 */
final class PicturesApi: NativeApi {
    private struct Refused: LocalizedError {
        let errorDescription: String?
    }

    private let screen: AppScreen

    /** Reads them, which the screen must not wait for. */
    private let reading = DispatchQueue(label: "auwla.pictures", qos: .userInitiated, attributes: .concurrent)

    init(screen: AppScreen) {
        self.screen = screen
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        if method == "drop" {
            for id in values(value)["ids"] as? [String] ?? [] {
                PictureStore.drop(id)
            }
            answer.give()
            return
        }

        let id = values(value)["id"] as? String ?? ""
        let address = values(value)["address"] as? String ?? ""
        file(at: address) { [reading] file in
            reading.async {
                do {
                    guard let picture = PictureStore.keep(file: try file.get(), name: id) else {
                        throw Refused(errorDescription: "it is no picture that the iPhone can read.")
                    }
                    answer.give(["width": picture.size.width, "height": picture.size.height])
                } catch {
                    answer.refuse("EncodingError", error.localizedDescription)
                }
            }
        }
    }

    /** What is at `address`: in the address itself, in a file that the person picked, or on a server. */
    private func file(at address: String, _ done: @escaping (Result<Data, Error>) -> Void) {
        if address.hasPrefix("data:") {
            done(DataAddress.parts(of: address).map { .success($0.0) } ?? .failure(Refused(errorDescription: "its address is not complete.")))
            return
        }
        guard let url = URL(string: address) else {
            done(.failure(Refused(errorDescription: "\(address) is no web address.")))
            return
        }
        // With the app's cookies, as a browser would.
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        request.setValue(screen.cookies.header(for: url), forHTTPHeaderField: "Cookie")
        URLSession.shared.dataTask(with: request) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if let data, status < 400 {
                done(.success(data))
            } else {
                done(.failure(error ?? Refused(errorDescription: "the server answered \(status).")))
            }
        }.resume()
    }
}

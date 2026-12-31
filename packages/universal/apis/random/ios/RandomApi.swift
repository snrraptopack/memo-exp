import Foundation

/** Random bytes nobody can guess, from which the page makes those of `crypto` (`apis/random/page.ts`). */
final class RandomApi: NativeApi {
    private static let seedBytes = 32

    init(screen: AppScreen) {}

    var state: Any? {
        // Swift's own generator is the system's, which is the one for keys.
        (0 ..< Self.seedBytes).map { _ in Int(UInt8.random(in: .min ... .max)) }
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        answer.refuseUnknown("random.\(method)")
    }
}

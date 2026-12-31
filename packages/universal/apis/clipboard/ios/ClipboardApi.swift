import UIKit

/** Copying and pasting text, for `navigator.clipboard` (`apis/clipboard/page.ts`). */
final class ClipboardApi: NativeApi {
    init(screen: AppScreen) {}

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        if method == "write" {
            UIPasteboard.general.string = value as? String ?? ""
            answer.give()
        } else {
            // The iPhone asks the person first, when another app put it there. It gives nothing when they say no.
            answer.give(UIPasteboard.general.string ?? "")
        }
    }
}

import UIKit

/** The iPhone's sheet to share a text or a link with, for `navigator.share` (`apis/share/page.ts`). */
final class ShareApi: NativeApi {
    private let screen: AppScreen

    init(screen: AppScreen) {
        self.screen = screen
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let data = values(value)
        let title = data["title"] as? String ?? ""
        let text = data["text"] as? String ?? ""
        let url = (data["url"] as? String).flatMap { URL(string: $0) }

        var items: [Any] = []
        if !text.isEmpty || url == nil {
            items.append(Words(text.isEmpty ? title : text, about: title))
        }
        if let url {
            items.append(url)
        }
        let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
        // An iPhone tells what came of it, as a browser does.
        sheet.completionWithItemsHandler = { _, isDone, _, error in
            if isDone {
                answer.give()
            } else {
                answer.refuse("AbortError", error?.localizedDescription ?? "the person chose nobody to share it with.")
            }
        }
        screen.present(sheet)
    }

    /** A text with a title, which is the subject when the person picks their mail. */
    private final class Words: NSObject, UIActivityItemSource {
        private let text: String
        private let title: String

        init(_ text: String, about title: String) {
            self.text = text
            self.title = title
        }

        func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any {
            text
        }

        func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
            text
        }

        func activityViewController(_ controller: UIActivityViewController, subjectForActivityType type: UIActivity.ActivityType?) -> String {
            title
        }
    }
}

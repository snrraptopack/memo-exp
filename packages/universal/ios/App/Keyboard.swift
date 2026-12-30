import UIKit

/**
 * The iPhone's keyboard, which is drawn over the app. The screen makes the page shorter by what it covers, as Android does
 * (`SystemBars.java`), and this scrolls the field that is typed in to where it is seen. Android's scrollers do that by
 * themselves, and Lynx turns off what the iPhone has for it.
 */
final class Keyboard {
    /** The keyboard comes, goes or has another size. */
    var onChange: (() -> Void)?

    /** Where it is on the phone's screen. Empty while it is not. */
    private var place = CGRect.zero

    private weak var page: UIView?

    init() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(move), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(leave), name: UIResponder.keyboardWillHideNotification, object: nil)
        // It is up already when a person goes on to the next field, and all has its place once it has come up.
        for name in [
            UITextField.textDidBeginEditingNotification,
            UITextView.textDidBeginEditingNotification,
            UIResponder.keyboardDidShowNotification,
        ] {
            center.addObserver(self, selector: #selector(showFieldSoon), name: name, object: nil)
        }
    }

    /** Keep the fields of `page` in view. */
    func follow(_ page: UIView) {
        self.page = page
    }

    /** How much of `view` it covers, from the bottom. One that floats, as an iPad's can, takes no room. */
    func height(over view: UIView) -> CGFloat {
        guard !place.isEmpty, let screen = view.window?.screen else {
            return 0
        }
        let covered = view.convert(place, from: screen.coordinateSpace)
        return covered.maxY < view.bounds.maxY ? 0 : max(0, view.bounds.maxY - covered.minY)
    }

    @objc
    private func move(_ news: Notification) {
        place = (news.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
        tell()
    }

    @objc
    private func leave() {
        place = .zero
        tell()
    }

    /** Not at once: the page hears first that a field has the focus, and so takes its new height for the keyboard's doing. */
    private func tell() {
        DispatchQueue.main.async { [weak self] in
            self?.onChange?()
            self?.showFieldSoon()
        }
    }

    // ---- The field in view -----------------------------------------------------------------

    /** How much of the page is to be seen above and below the field. */
    private static let around: CGFloat = 12

    /** Once Lynx has laid the page out. */
    @objc
    private func showFieldSoon() {
        DispatchQueue.main.async { [weak self] in
            self?.showField()
        }
    }

    private func showField() {
        guard !place.isEmpty, let page, let field = Self.focused(in: page) else {
            return
        }
        // Each scroller it is in. A field for several lines is one itself, which keeps its cursor in view.
        var outer = field.superview
        while let view = outer, view !== page {
            if let scroller = view as? UIScrollView {
                let box = field.convert(field.bounds, to: scroller).insetBy(dx: 0, dy: -Self.around)
                scroller.scrollRectToVisible(box, animated: false)
            }
            outer = view.superview
        }
    }

    private static func focused(in view: UIView) -> UIView? {
        if view.isFirstResponder {
            return view
        }
        for inner in view.subviews {
            if let found = focused(in: inner) {
                return found
            }
        }
        return nil
    }
}

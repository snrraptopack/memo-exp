#if DEBUG
import UIKit

/**
 * What stands on the screen, as text: each view with its place, and what may keep it from being seen. The test in `Look/`
 * asks for it (`AUWLA_BOXES`), since a picture does not say why something is missing in it.
 */
enum Boxes {
    /** Write them to `Documents/boxes.txt` once the page has had time to come, when the test asked. */
    static func writeSoon(of view: UIView) {
        guard ProcessInfo.processInfo.environment["AUWLA_BOXES"] != nil else {
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
            let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? lines(of: view, depth: 0).joined(separator: "\n")
                .write(to: folder.appendingPathComponent("boxes.txt"), atomically: true, encoding: .utf8)
        }
    }

    private static func lines(of view: UIView, depth: Int) -> [String] {
        let frame = view.frame
        var line = String(repeating: "  ", count: depth) + "\(type(of: view))"
        line += String(format: " %.0f,%.0f %.0fx%.0f", frame.minX, frame.minY, frame.width, frame.height)
        if view.isHidden { line += " hidden" }
        if view.alpha < 1 { line += " alpha=\(view.alpha)" }
        if view.clipsToBounds { line += " clips" }
        if !CATransform3DIsIdentity(view.layer.transform) {
            let moved = view.layer.transform
            line += String(format: " moved=%.0f,%.0f scaled=%.2f,%.2f", moved.m41, moved.m42, moved.m11, moved.m22)
        }
        if let scroller = view as? UIScrollView {
            line += String(format: " holds=%.0fx%.0f", scroller.contentSize.width, scroller.contentSize.height)
        }
        if let animations = view.layer.animationKeys(), !animations.isEmpty { line += " animates=\(animations)" }
        return [line] + view.subviews.flatMap { lines(of: $0, depth: depth + 1) }
    }
}
#endif

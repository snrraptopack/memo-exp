import XCTest

/**
 * Opens the app and does what a file says, a step on each line, so other steps need no other build of this (`../steps/`):
 *
 *     wait 2                        do nothing for two seconds
 *     picture 1-opened              keep a picture of the screen
 *     tap 0.5 0.9                   touch a place, as parts of the screen's width and height
 *     tap "Create an account"       touch the first thing with these words, once it is there
 *     phone "Allow"                 touch the first thing with these words outside the app: in a question of the iPhone's, or a
 *                                   notification
 *     tap field 2                   touch the second field for text on the screen
 *     type Ama Mensah               type into the field that has the focus
 *     keys thank you                the same by the keyboard's own keys, which are slower. For a `<textarea>`: this tool
 *                                   takes the field that Lynx lays over it for the hint, which nobody can type into
 *     enter                         press the keyboard's Enter
 *     drag 0.1 0.5 0.4 0.5          from the first place to the second
 *     drag "Dance" 0.5 0            from the first thing with these words, that far across and down
 *     see "Ama Mensah"              fail unless these words come onto the screen
 *     gone "Someday I"              fail unless these words leave it
 *
 * A line that is empty or begins with `#` is no step.
 */
final class Look: XCTestCase {
    private let app = XCUIApplication()

    /** What is around the app: the iPhone's own questions, and its notifications. */
    private let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /**
     * How long something may take to come onto the screen, in seconds. GitHub's Mac is at times so busy that a page which takes one
     * second otherwise takes twenty. A step goes on as soon as the thing is there, so only one that fails waits this long.
     */
    private let patience: TimeInterval = 60

    func testSteps() throws {
        // The first step that fails is the last.
        continueAfterFailure = false
        let environment = ProcessInfo.processInfo.environment
        let file = try XCTUnwrap(environment["STEPS"], "Which steps? Give the file's path as TEST_RUNNER_STEPS.")
        let steps = try String(contentsOfFile: file, encoding: .utf8)

        app.launchEnvironment["AUWLA_BOXES"] = "1"
        app.launch()
        for line in steps.components(separatedBy: .newlines) {
            let step = line.trimmingCharacters(in: .whitespaces)
            if !step.isEmpty, !step.hasPrefix("#") {
                XCTContext.runActivity(named: step) { _ in run(step) }
            }
        }
    }

    private func run(_ step: String) {
        let parts = step.split(separator: " ", maxSplits: 1).map(String.init)
        let rest = parts.count > 1 ? parts[1] : ""
        let numbers = rest.split(separator: " ").compactMap { Double($0) }

        switch parts[0] {
        case "wait":
            Thread.sleep(forTimeInterval: numbers.first ?? 1)
        case "picture":
            keepPicture(rest)
        case "type":
            keepFocus()
            app.typeText(rest)
        case "keys":
            keepFocus()
            rest.forEach(press)
        case "enter":
            app.typeText("\n")
        case "see":
            _ = find(words(rest))
        case "gone":
            waitUntilGone(words(rest))
        case "phone":
            let thing = phone.descendants(matching: .any).matching(NSPredicate(format: "label == %@", words(rest))).firstMatch
            let some = phone.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words(rest))).firstMatch
            guard thing.waitForExistence(timeout: patience) || some.exists else {
                keepPicture("without")
                return XCTFail("The iPhone shows no \(rest).")
            }
            middle(of: thing.exists ? thing : some).tap()
        case "tap" where rest.hasPrefix("\""):
            find(words(rest)).map(middle)?.tap()
        case "tap" where rest.hasPrefix("field ") && numbers.count == 1:
            let field = fields.element(boundBy: Int(numbers[0]) - 1)
            field.tap()
            touchedField = field
        case "tap" where numbers.count == 2:
            at(numbers[0], numbers[1]).tap()
        case "drag" where rest.hasPrefix("\""):
            // What stands before the last quote, and the two numbers after it.
            let quoted = rest.components(separatedBy: "\"")
            let far = quoted[quoted.count - 1].split(separator: " ").compactMap { Double($0) }
            guard far.count == 2, let from = find(quoted[1]).map(middle) else {
                return XCTFail("It takes words that are there, and how far across and down: \(step)")
            }
            let size = app.frame.size
            from.press(forDuration: 0.1, thenDragTo: from.withOffset(CGVector(dx: far[0] * size.width, dy: far[1] * size.height)))
        case "drag" where numbers.count == 4:
            at(numbers[0], numbers[1]).press(forDuration: 0.1, thenDragTo: at(numbers[2], numbers[3]))
        default:
            XCTFail("There is no such step: \(step)")
        }
    }

    /** The fields for text, from the top of the page down: for one line, for a password and for several lines. */
    private var fields: XCUIElementQuery {
        let types: [XCUIElement.ElementType] = [.textField, .secureTextField, .textView]
        return app.descendants(matching: .any).matching(NSPredicate(format: "elementType IN %@", types.map(\.rawValue)))
    }

    /** The field that was touched last. */
    private var touchedField: XCUIElement?

    /**
     * Touch the field again if it has lost the focus, as a person does. On a slow Mac the simulator takes ten seconds for its first
     * keyboard, then finds the connection to that gone (`KeyboardArbiter … failedConnection`), and closes it.
     */
    private func keepFocus() {
        if let touchedField, touchedField.exists, touchedField.value(forKey: "hasKeyboardFocus") as? Bool == false {
            touchedField.tap()
        }
    }

    /** Press the key for a letter or the space, whether the keyboard shows its letters large or small. */
    private func press(_ letter: Character) {
        app.keyboards.keys.matching(NSPredicate(format: "label ==[c] %@", String(letter))).firstMatch.tap()
    }

    /** What stands between the quotes. */
    private func words(_ quoted: String) -> String {
        quoted.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
    }

    /** The first thing on the screen with these words, once it is there. Without it, what is there instead is kept. */
    private func find(_ words: String) -> XCUIElement? {
        let all = app.descendants(matching: .any)
        let some = all.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        if some.waitForExistence(timeout: patience) {
            // Rather the one that says nothing else: "Send", and not "Send photos".
            let exact = all.matching(NSPredicate(format: "label == %@", words)).firstMatch
            return exact.exists ? exact : some
        }
        keepPicture("without")
        let instead = XCTAttachment(string: app.debugDescription)
        instead.name = "without"
        instead.lifetime = .keepAlways
        add(instead)
        XCTFail("\"\(words)\" did not come onto the screen.")
        return nil
    }

    /** So a touch that met something else does not pass for one that worked. */
    private func waitUntilGone(_ words: String) {
        let those = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        let leaving = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: those)
        if XCTWaiter().wait(for: [leaving], timeout: patience) != .completed {
            keepPicture("still")
            XCTFail("\"\(words)\" stayed on the screen.")
        }
    }

    private func middle(of thing: XCUIElement) -> XCUICoordinate {
        thing.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    }

    /** A place on the screen, as parts of its width and height. */
    private func at(_ across: Double, _ down: Double) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: across, dy: down))
    }

    private func keepPicture(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}

import XCTest

/** Opens the app, goes through Ride and keeps a picture of each step. */
final class Look: XCTestCase {
    private let app = XCUIApplication()

    func testPages() {
        app.launchEnvironment["AUWLA_BOXES"] = "1"
        app.launch()
        keep("1-opened", after: 7)

        at(0.5, 0.907).tap()
        keep("2-second-tab", after: 2)
        at(0.685, 0.907).tap()
        keep("3-third-tab", after: 2)
        at(0.316, 0.907).tap()
        keep("4-first-tab", after: 2)

        // The lock slides open, and the ride begins.
        at(0.12, 0.543).press(forDuration: 0.1, thenDragTo: at(0.45, 0.543))
        keep("5-unlocked", after: 2)
        at(0.75, 0.543).tap()
        keep("6-ride", after: 5)
        keep("7-riding", after: 4)
    }

    /** A place on the screen, as parts of its width and height. */
    private func at(_ across: CGFloat, _ down: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: across, dy: down))
    }

    /** A picture of the whole screen, once what moves on it has come to rest. */
    private func keep(_ name: String, after seconds: TimeInterval) {
        Thread.sleep(forTimeInterval: seconds)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}

import XCTest

/** Opens the app, goes through Ride and keeps a picture of each step. */
final class Look: XCTestCase {
    private let app = XCUIApplication()

    func testPages() {
        XCUIDevice.shared.appearance = .light
        app.launchEnvironment["AUWLA_BOXES"] = "1"
        app.launch()
        keep("1-opened", after: 7)

        touch(0.5, 0.907)
        keep("2-second-tab", after: 2)
        touch(0.685, 0.907)
        keep("3-third-tab", after: 2)
        touch(0.316, 0.907)
        keep("4-first-tab", after: 2)

        // The look changes while the app is open, and it opens in it.
        XCUIDevice.shared.appearance = .dark
        keep("5-turned-dark", after: 3)
        app.terminate()
        app.launch()
        keep("6-opened-dark", after: 5)
        XCUIDevice.shared.appearance = .light
    }

    /** Press a place on the screen, as parts of its width and height. */
    private func touch(_ across: CGFloat, _ down: CGFloat) {
        app.coordinate(withNormalizedOffset: CGVector(dx: across, dy: down)).tap()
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

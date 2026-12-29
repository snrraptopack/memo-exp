import XCTest

/** Opens the app, goes through Ride's tabs and keeps a picture of each. */
final class Look: XCTestCase {
    func testPage() {
        let app = XCUIApplication()
        app.launchEnvironment["AUWLA_BOXES"] = "1"
        app.launch()
        keep("1-opened", after: 7)

        touch(app, 0.5, 0.907)
        keep("2-second-tab", after: 3)
        touch(app, 0.685, 0.907)
        keep("3-third-tab", after: 3)

        XCUIDevice.shared.appearance = .dark
        touch(app, 0.316, 0.907)
        keep("4-dark", after: 3)
        XCUIDevice.shared.appearance = .light
    }

    /** Press a place on the screen, as parts of its width and height. */
    private func touch(_ app: XCUIApplication, _ across: CGFloat, _ down: CGFloat) {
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

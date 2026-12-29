import XCTest

/** Opens the app and keeps a picture of what it shows. */
final class Look: XCTestCase {
    func testPage() {
        let app = XCUIApplication()
        app.launch()
        keep("1-opened", after: 6)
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

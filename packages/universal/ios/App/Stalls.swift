#if DEBUG
import Foundation

/**
 * Says in the log when the screen stands still, which a picture cannot tell from a page that has nothing more to show. The
 * run on GitHub's Mac then writes down what the app was busy with (`.github/workflows/ios.yml`).
 */
enum Stalls {
    /** How long the main thread may take to answer, in seconds. */
    private static let patience = 1.5

    static func watch() {
        let watcher = Thread {
            while true {
                let answered = DispatchSemaphore(value: 0)
                DispatchQueue.main.async { answered.signal() }
                if answered.wait(timeout: .now() + patience) == .timedOut {
                    NSLog("Auwla: the screen stands still.")
                    answered.wait()
                    NSLog("Auwla: the screen goes on.")
                }
                Thread.sleep(forTimeInterval: 0.5)
            }
        }
        watcher.name = "dev.auwla.stalls"
        watcher.start()
    }
}
#endif

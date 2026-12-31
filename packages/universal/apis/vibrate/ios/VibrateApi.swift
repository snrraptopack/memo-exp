import AudioToolbox
import CoreHaptics

/** A buzz, or a pattern of them, for `navigator.vibrate` (`apis/vibrate/page.ts`). */
final class VibrateApi: NativeApi {
    /** Plays patterns. An iPad has none, and neither has the simulator. */
    private lazy var engine: CHHapticEngine? = {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics, let engine = try? CHHapticEngine() else {
            return nil
        }
        engine.playsHapticsOnly = true
        engine.isAutoShutdownEnabled = true
        return engine
    }()

    private var playing: CHHapticPatternPlayer?

    init(screen: AppScreen) {}

    /** `value` is how long to buzz and to pause in turn, in milliseconds. */
    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let times = (value as? [Any] ?? []).map { ($0 as? NSNumber)?.doubleValue ?? 0 }
        // Another one takes the place of the last, and one without any time only ends it.
        try? playing?.stop(atTime: CHHapticTimeImmediate)
        playing = nil
        if times.contains(where: { $0 > 0 }) {
            play(times)
        }
        answer.give()
    }

    private func play(_ times: [Double]) {
        var start = 0.0
        var buzzes: [CHHapticEvent] = []
        for (index, time) in times.enumerated() {
            let seconds = time / 1000
            if index % 2 == 0, seconds > 0 {
                buzzes.append(CHHapticEvent(
                    eventType: .hapticContinuous,
                    parameters: [CHHapticEventParameter(parameterID: .hapticIntensity, value: 1), CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5)],
                    relativeTime: start,
                    duration: seconds
                ))
            }
            start += seconds
        }
        guard let engine, !buzzes.isEmpty else {
            // One buzz of the iPhone's own length, where there is one.
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
            return
        }
        do {
            try engine.start()
            let player = try engine.makePlayer(with: CHHapticPattern(events: buzzes, parameters: []))
            try player.start(atTime: CHHapticTimeImmediate)
            playing = player
        } catch {
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        }
    }
}

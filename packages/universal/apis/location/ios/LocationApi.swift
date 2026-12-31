import CoreLocation

/** Where the iPhone is, once or as it moves, for `navigator.geolocation` (`apis/location/page.ts`). */
final class LocationApi: NSObject, NativeApi, CLLocationManagerDelegate {
    private static let turnedOff = "location is turned off on this iPhone."

    private let screen: AppScreen

    /** Asks the person, and hears what they say. */
    private let asker = CLLocationManager()

    /** What goes on once they have answered. */
    private var questions: [() -> Void] = []

    /** The watches going on, by the page's number for each, and those looking for one place. */
    private var watches: [Int: Watch] = [:]
    private var searches: [ObjectIdentifier: Search] = [:]

    init(screen: AppScreen) {
        self.screen = screen
        super.init()
        asker.delegate = self
        // For `PermissionsApi`.
        screen.placeState = Self.state
    }

    /** Whether the person allows it, as `AppScreen.placeState` says. It is `denied` too while location is off for the whole iPhone. */
    private static func state() -> String {
        switch CLLocationManager().authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: return "granted"
        case .notDetermined: return "prompt"
        default: return "denied"
        }
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let values = values(value)
        let precise = values["precise"] as? Bool ?? false
        switch method {
        case "allow":
            whenAllowed(answer, use: { answer.give() })
        case "now":
            whenAllowed(answer, use: { self.now(precise, values["maximumAge"] as? Double ?? 0, answer) })
        case "watch":
            let number = values["watch"] as? Int ?? 0
            let watch = {
                self.watches[number] = Watch(precise) { [screen = self.screen] news in
                    screen.tell("location", news.merging(["watch": number]) { own, _ in own })
                }
                answer.give()
            }
            // While location is turned off the watch hears so, and gets places once the person turns it on.
            whenAllowed(answer, turnedOff: watch, use: watch)
        case "stop":
            watches.removeValue(forKey: values["watch"] as? Int ?? 0)?.end()
            answer.give()
        default:
            answer.refuseUnknown("location.\(method)")
        }
    }

    // ---- Asking the person -----------------------------------------------------------------

    private func whenAllowed(_ answer: Answer, turnedOff: (() -> Void)? = nil, use: @escaping () -> Void) {
        switch Self.state() {
        case "granted":
            use()
        case "prompt":
            questions.append { [weak self] in self?.whenAllowed(answer, turnedOff: turnedOff, use: use) }
            asker.requestWhenInUseAuthorization()
        default:
            // The iPhone says no more than "denied". Whether it is turned off altogether takes it a moment to tell.
            DispatchQueue.global().async {
                let isOn = CLLocationManager.locationServicesEnabled()
                DispatchQueue.main.async {
                    if isOn {
                        answer.refuse("NotAllowedError", "the person did not allow the app to know where they are.")
                    } else if let turnedOff {
                        turnedOff()
                    } else {
                        answer.refuse("NotReadableError", Self.turnedOff)
                    }
                }
            }
        }
    }

    /** Also called as the app starts, with what the person said before. */
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager.authorizationStatus != .notDetermined else {
            return
        }
        let answered = questions
        questions = []
        answered.forEach { $0() }
        screen.answered()
    }

    // ---- The places ------------------------------------------------------------------------

    /** The place now, or one known already that is no older than the page takes, in milliseconds. */
    private func now(_ precise: Bool, _ maximumAge: Double, _ answer: Answer) {
        if let known = asker.location, -known.timestamp.timeIntervalSinceNow * 1000 <= maximumAge {
            answer.give(Self.position(known))
            return
        }
        let search = Search(precise) { [weak self] search, place in
            self?.searches[ObjectIdentifier(search)] = nil
            if let place {
                answer.give(Self.position(place))
            } else {
                answer.refuse("NotReadableError", "the iPhone could not tell where it is.")
            }
        }
        searches[ObjectIdentifier(search)] = search
        search.begin()
    }

    /** A place as the web gives it. What the iPhone does not know is left out. */
    private static func position(_ place: CLLocation) -> [String: Any] {
        var position: [String: Any] = [
            "latitude": place.coordinate.latitude,
            "longitude": place.coordinate.longitude,
            "accuracy": place.horizontalAccuracy,
            "timestamp": (place.timestamp.timeIntervalSince1970 * 1000).rounded(),
        ]
        // Below zero stands for not known.
        if place.verticalAccuracy > 0 {
            position["altitude"] = place.altitude
            position["altitudeAccuracy"] = place.verticalAccuracy
        }
        if place.course >= 0 {
            position["heading"] = place.course
        }
        if place.speed >= 0 {
            position["speed"] = place.speed
        }
        return position
    }

    private static func manager(_ precise: Bool) -> CLLocationManager {
        let manager = CLLocationManager()
        manager.desiredAccuracy = precise ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
        return manager
    }

    /** Looks for the place once. */
    private final class Search: NSObject, CLLocationManagerDelegate {
        private let manager: CLLocationManager
        private var found: ((Search, CLLocation?) -> Void)?

        init(_ precise: Bool, _ found: @escaping (Search, CLLocation?) -> Void) {
            manager = LocationApi.manager(precise)
            self.found = found
        }

        func begin() {
            manager.delegate = self
            manager.requestLocation()
        }

        func locationManager(_ manager: CLLocationManager, didUpdateLocations places: [CLLocation]) {
            end(places.last)
        }

        func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
            end(nil)
        }

        private func end(_ place: CLLocation?) {
            found?(self, place)
            found = nil
        }
    }

    /** Tells of each new place until it is ended. */
    private final class Watch: NSObject, CLLocationManagerDelegate {
        private let manager: CLLocationManager
        private let tell: ([String: Any]) -> Void

        /** Whether the page has heard that location is turned off, since the last place. */
        private var saidOff = false

        init(_ precise: Bool, _ tell: @escaping ([String: Any]) -> Void) {
            manager = LocationApi.manager(precise)
            self.tell = tell
            super.init()
            // This calls the first of the three below.
            manager.delegate = self
        }

        func end() {
            manager.delegate = nil
            manager.stopUpdatingLocation()
        }

        func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
            if LocationApi.state() == "granted" {
                manager.startUpdatingLocation()
            } else {
                sayOff()
            }
        }

        func locationManager(_ manager: CLLocationManager, didUpdateLocations places: [CLLocation]) {
            saidOff = false
            if let place = places.last {
                tell(["position": LocationApi.position(place)])
            }
        }

        func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
            // The iPhone goes on looking after any other.
            if (error as? CLError)?.code == .denied {
                sayOff()
            }
        }

        private func sayOff() {
            if !saidOff {
                saidOff = true
                tell(["problem": LocationApi.turnedOff])
            }
        }
    }
}

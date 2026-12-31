/**
 * The native APIs this app has, by the name the page calls each by. The page has only those its app uses, whatever is here.
 * A tool that builds an app for a store will write this file anew with those, as `auwla android` does for Android.
 */
enum NativeApis {
    static let all: [String: NativeApi.Type] = [
        "battery": BatteryApi.self,
        "clipboard": ClipboardApi.self,
        "contacts": ContactsApi.self,
        "download": DownloadApi.self,
        "files": FilesApi.self,
        "locales": LocalesApi.self,
        "location": LocationApi.self,
        "notification": NotificationApi.self,
        "permissions": PermissionsApi.self,
        "pictures": PicturesApi.self,
        "random": RandomApi.self,
        "share": ShareApi.self,
        "unlock": UnlockApi.self,
        "vibrate": VibrateApi.self,
        "wakelock": WakelockApi.self,
    ]
}

/**
 * The native APIs this app has, by the name the page calls each by. `auwla ios` writes this file anew for each app, with the ones
 * it uses (`src/ios/ios-project.ts`), as `auwla android` does with `NativeApis.java`.
 *
 * Here it has all of them, for this repository's own test app: that is built once, and then each example's page is put into it.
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

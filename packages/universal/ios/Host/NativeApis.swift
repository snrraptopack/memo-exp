/**
 * All the native APIs, for this repository's own test app: that is built once, and then each example's page is put into it. It
 * is there in place of `../App/NativeApis.swift`, which `auwla ios` writes anew for each app, with only those it uses.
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

# The Android app

`auwla android` (`src/android/android.ts`) builds the app, copies the Gradle project `android/` to `.auwla/android/` with the bundle and the
app's settings, and builds, installs and opens it. The [guide](../../docs/native/running-and-publishing.md#running-on-an-android-phone-npx-auwla-android)
says how to use it. It is built for Android 16 and runs on 8.1 and later. In its source,
`android/app/src/main/java/dev/auwla/host/`:

| File | What it does |
| --- | --- |
| `AuwlaApplication` | Starts Lynx, with the services it leaves to the app: pictures and the log |
| `MainActivity`, `AppScreen` | The screen: shows the page, gives it its start data, hands on the answers that Android gives to a screen |
| `PageView` | The view of the whole page: `touch-action`, no grey over it when a keyboard's key is pressed |
| `HostBridgeModule`, `HostCalls` | The page's messages, and its calls to the device ([native APIs](native-apis.md)) |
| `PageNetwork`, `WebSocketModule`, `Cookies`, `MediaCookies` | The network |
| `Device`, `SavedValues`, `SystemBars`, `BarIcons` | The phone's state, the saved values, the bars |
| `TextFieldUI`, `TextAreaUI`, `FieldLetters`, `FieldFocus`, `FieldKeyboard` | [Text fields](page.md#text-fields) |
| `BoxView`, `BoxBehaviors`, `Mask`, `TextBehaviors`, `AppFonts`, `PictureSizes`, `PictureBehavior` | How things are drawn ([styles](styles.md)) |
| `LinkScreen` | Where [links that open the app](native-apis.md#links-that-open-the-app) come in |

The code of an element or an API is in its own folder, `elements/…/android` or `apis/…/android`, and is copied only when the app uses it.

## The icon stays until the page is there

`MainActivity` draws nothing until Lynx says that the page is laid out (`waitForPage`) and the page has an element with a size
(`hasContent`), for 6 seconds at most. Lynx also lays out the empty page of an app that still waits for its first data. A scroll view
does not count by itself, as the page stands in one before the app is there. When you change this, look at several starts, and at one
with a slow server.

## Show each change as it is saved

```text
a file is saved ─▶ the build ─▶ GET /next answers 200
                                        │
the page opens where it was ◀─ GET /bundle ◀─ Activity.recreate()
```

With `--watch`, `src/android/live-updates.ts` serves each new bundle on `127.0.0.1`, and `adb reverse` leads the phone's port 3100 there, set
again for each change, since pulling the cable out ends it. `LiveUpdates.java` starts the whole screen again, so nothing of the old page
lingers. The pages the person went through are in the start data. It is in debug builds only.

The app itself is built again only for what a bundle cannot bring: a native API, an element, a plugin's code, or a changed
`native.config.ts` or icon (`needsNewApp`). The server is `auwla dev`'s, so a changed server function needs no build.

## A picked file stays with the host

The page's script shares its thread with the screen. A photo turned into bytes and back there made the phone stand still for ten
seconds. So the page has only a picked file's number, name, type and size (`HostPiece`, `lynx/web-platform/blob.ts`). A request body with
one goes to the host in `parts`, and the host puts the bytes in (`PartsBody.java`, `picked-files.js`). An `<img>` gets its `file:`
address. The bytes come to the page only when the app reads them, 48 KB at a time.

Fresco decodes a picture with 2,048 pixels on its longer side at most (`AuwlaApplication`), as Android closes an app that draws more
than 100 MB.

## The phone's bars and keyboard

The app's window fills the whole screen, as Android 15 requires. By default the page gets the space between the bars, with `background`
behind them. With `edgeToEdge: true` the page gets the whole screen and keeps clear with `env(safe-area-inset-top)`. An app that asks for
it and has no such style is built without it, and the command says so (`keepClear`).

Lynx gives `env()` no value, so the build writes each as a variable (`css-insets.ts`), and the page sets them from what the app sends
(`safe-area.ts`). A `max()` with a variable in it is worked out by the page too, as Lynx takes only its plain length.

The keyboard takes its room from the page either way. `BarIcons` looks at what is drawn under the bars, 200 ms after it was drawn, and
makes their icons dark or light to suit.

## Read how the app starts, and why it froze

**Look here first when an app starts slowly, stutters or "isn't responding".** Nobody has to run `adb` for it. While
`auwla android --watch` runs, the app reports of itself to `.auwla/app-report.txt` in its own folder:

- **Its start**: the time to open, for its screen, for the bundle and for the page (`StartReport.java`).
- **Each stop** of its main thread of more than 0.4 s, and the three places in the code it was seen in most.
- **Why it closed the last time**, at its next start, from Android 11 on (`LastEnd.java`).
- **Errors that Lynx reports.**
- **Each touch, twice**: as the phone saw it (`TouchReport.java`) and as the page heard it (`touch-notes.ts`). No second line means that
  Lynx told no element. A `pointerup` missing after a `pointerdown` means that the app cannot follow the finger.

The file is added to for each run, with times in UTC. A build without `--watch` reports nothing.

How to read a stop, by the first lines of its place:

| It was in | It means |
| --- | --- |
| `HardwareRenderer.nSyncAndDrawFrame` | It waits for the graphics. On the emulator, that is mostly the emulator |
| `nativeLoadTemplate…`, `createUI`, `createView` | Lynx builds the page |
| `WebViewChromium`, `AwBrowserProcess`, `J.N…` | Android's browser engine, for an `<iframe>` |
| `dev.auwla.host…` | Our own Java |
| `MessageQueue.nativePollOnce` | For a short stop, nothing. For a long one, **our own code**: Lynx runs the page's script and layout inside this call, and the report cannot look into it |

"0.0 s to open" means that the app was still in memory, so that start is no measure of a cold one.

What made starts slow, and has to stay as it is:

- **The app is not marked debuggable** (`build.gradle.kts`). Android runs the Java of a debuggable app without its usual speed-ups, and
  Lynx makes every element in Java: 4.5 s to the first page and not 1.4. Measure in a build without the mark.
- **The phone's languages** take half a second to read. They are kept until something changes (`LocaleReader.VERSION`), and read on a
  thread of their own.
- **An `<iframe>`** is made after the page's first frame, as the first one starts a browser engine on the main thread.
- **A touch made while the page is still busy with the one before is left out** (`dispatchTouchEvent`). Android gives them all afterwards,
  and a button pressed three times opened, closed and opened its panel.

## Release

`auwla android --release` writes an `.aab` for Google Play and an `.apk` to try ([guide](../../docs/native/running-and-publishing.md#publishing-for-android-npx-auwla-android---release)).
The key is in `~/.auwla/keys/`, outside the project (`android-key.ts`), or named in the environment.

- A release holds the libraries for phones only. The emulator's are in debug builds: Fresco's for `x86_64` do not load with the 16 KB
  memory pages that Google Play asks for.
- On the emulator, Lynx's library for `<svg>` is missing, so a debug build draws it with AndroidSVG (`EmulatorSvg.java`).
- The emulator ends by itself at a soft shadow with OpenGL. So `auwla android` switches it to Vulkan where it has that (`openCommands`),
  and never a phone, whose settings are its owner's.

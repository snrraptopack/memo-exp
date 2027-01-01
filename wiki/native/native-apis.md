# Native APIs

What a phone or a PC can do besides drawing the page, and what an Auwla app will write to use it.
The first table is built; the rest is a plan.

## The rule

**Where the web has an API, that is the API.** An app calls `navigator.share()`, and the native target
makes it work. Code written for the browser then runs as it is, there is nothing new to learn, and
the browser's own documentation applies.

**Where the web has none, or a poor one, it is a small module of `@auwla/universal`**, as `unlock`
is. It works on every target, and says so where a target can't do it.

**Every one can be asked whether it is there.** A desktop has no vibration and a browser may refuse
the clipboard, so an app checks (`'share' in navigator`) before it shows a button.

## What works now

| What | What the app writes |
| --- | --- |
| Requests and live data | `fetch`, `WebSocket`, server functions |
| Saved values | `localStorage` |
| Navigation and the phone's back button | the router |
| Screen edges | `env(safe-area-inset-top)` |
| Scrolling and focus | a `ref`: `scrollTo()`, `focus()`, `blur()` |
| The desktop's title and menus | `<head>` |
| The desktop's window, from a [title bar of the page's own](lynx.md#a-title-bar-of-the-pages-own) | `window.minimize()`, `maximize()`, `restore()`, `close()` |
| Copy and paste | `navigator.clipboard.writeText()`, `readText()` |
| Share, on a phone | `navigator.share({ title, text, url })` |
| Vibration, on a phone | `navigator.vibrate(10)` |
| Links out of the app | `<a href="https://…">`, `tel:`, `mailto:`, `location.assign()` |
| Pick files, on a phone or a PC | `pickFiles()`, from `@auwla/universal/files` |
| Keep a file: a phone's downloads, a save dialog on a PC | `<a href="…" download="drawing.png">`, and `document.createElement('a')` with `click()` |
| Pictures in code, and on a canvas | `new Image()`, `createImageBitmap()`, `drawImage()`, `createPattern()` |
| Take a photo, on a phone | `takePhoto()`, from the same |
| Notifications from the app | `new Notification()`, `Notification.requestPermission()`, with `navigate` for the page a press opens |
| Notifications from the server, on a phone, while the app is closed | `window.pushManager.subscribe()`, and `sendPush()` of `@auwla/server/push` |
| Someone from the phone's contacts | `navigator.contacts.select(['name', 'tel'])` |
| The screen stays on | `navigator.wakeLock.request('screen')` |
| How full the phone is | `navigator.getBattery()` |
| Where the phone is | `navigator.geolocation` |
| Where it is while the screen is off | `whileHidden` of `watchPosition()` |
| What the person allows | `navigator.permissions.query()`, and `openSettings()` from `@auwla/universal/permissions` |
| Sign-in cookies | nothing: `Set-Cookie` works |
| Online or not | `navigator.onLine`, `online`, `offline` |
| The app in front or behind | `document.visibilityState`, `visibilitychange` |
| Dark mode | `@media (prefers-color-scheme: dark)`, `matchMedia` |
| The window's size | `@media`, `matchMedia`, `innerWidth`, `resize` |
| Language | `navigator.language`, `navigator.languages` |

## How it works

```text
main thread            background thread         host
navigator.share() ── host-call ──▶ serveHostCalls() ──▶ HostCalls.java, or desktop/host-calls.js
                  ◀─ host-answer ─
```

- **Each API has a folder** in [apis/](../../packages/universal/apis), with all that belongs to it:

  | | |
  | --- | --- |
  | `about.ts` | How the build finds that an app uses it, and what Android needs for it |
  | `page.ts` | The web's API, made of numbered calls ([host-calls.ts](../../packages/universal/lynx/host/host-calls.ts)) |
  | `android/` | The class that answers them on a phone, with its resources and its part of the manifest |
  | `ios/` | The class that answers them on an iPhone |
  | `desktop.js` | The desktop's answers, where a PC can do it |
  | `app.ts` | The module an app imports, where the web has no name for it: `pickFiles`, `unlock`, `openSettings` |

  To add one, make its folder and name it in [index.ts](../../packages/universal/apis/index.ts), and in
  [host-calls.js](../../packages/universal/desktop/host-calls.js) if it has a `desktop.js`. A test tells of one left out.
- **Some of it takes a while.** Android tells the app's screen, not whoever asked, when the person has
  answered a permission or come back from the camera.
  [AppScreen.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/AppScreen.java) hands
  each answer to the API that asked, and sends the page what an API tells by itself (`host-event`), such
  as a new place or the press of a notification.
- **What the host says becomes JavaScript's own** where it enters the page (`ownData`, [host-calls.ts](../../packages/universal/lynx/host/host-calls.ts)).
  Lynx hands over tables of its own. They read like objects and lists, but `list.sort()` throws, `Object.defineProperty` does nothing, and
  `Reflect.ownKeys`, `WeakRef` and `Proxy` refuse them, so Auwla could not see an edit of one (found on Android, 2026-12-30). A new way
  for a value to reach an app from Lynx or the host has to do the same.
- **The host names what it has** in the page's start data, and the page adds only that to `navigator`.
  So `'share' in navigator` is true on a phone and false on the desktop.

**The app can be opened at one of its pages.** An intent with `dev.auwla.open` (`AppScreen.opening`, and `AppPage.at` for a plugin) says which. An app that
was closed starts there with its first page behind it (`StartData.openAt`), and one that runs goes there (`HostRequest.openAt`, `openPage`). A press of
`new Notification()` goes through the API instead, since a handler may keep the app where it is. What comes while the page is still starting is kept until
it has (`MainActivity.openedWith`). Android may make the screen anew with an intent of days ago, which counts for nothing then. Checked on an emulator
(Android 16, 2026-12-30): open, closed, and at 0.3, 1 and 1.8 seconds into a start.

**Types that `lib.dom` lacks** are in [web-types.ts](../../packages/compiler/src/web-types.ts), so every app has them.

**An app has only what it uses.** The build bundles the app, then looks in the finished code, its
libraries' included, for each API: a member of `navigator`, a global, or a text that only a module's code
holds ([native-apis.ts](../../packages/universal/src/build/native-apis.ts)). If it
finds any, it bundles once more with those. `auwla android` then copies only their Java into the app's
project, with their resources and permissions. `leaveOut` in `native.config.ts` drops
one that a library mentions and the app does not want.

## Permissions

**An app writes none down.** Each API's `about.ts` names the Android permissions it needs, and the build puts in those of the APIs it
found. A person is asked at the first use, by the API itself.

- **Some uses need more.** `permissionsWhen` names a permission with the pattern of the code that needs it: `ACCESS_FINE_LOCATION`
  only goes in with an `enableHighAccuracy` that is not a plain `false`. It errs towards having it.
- **The build says where each comes from** (`neededPermissions`, `permissionLines`): the app's files whose code uses the API, or a
  library. A save under `--watch` that needs one more installs the app again, as Android reads them from the app's manifest.
- **`asks: true`** marks an API whose permission the person is asked for. `reasons` in `native.config.ts` may have a sentence for each.
  It is in the app as Java (`NativeApis.reasonFor`), and shown before a second question.
- **What the person said** is `AppScreen.stateOf`. Android tells only whether it is allowed, and whether a second question should be
  explained, which is true after the first no and false again after the second. So the app keeps that there was a first no. A question
  put away without an answer is none, and stays `prompt`.
- **It can change while the app is open.** `navigator.permissions` and `Notification.permission` ask the host again as the app comes
  back to the front, which is when the person may come from the phone's settings.
- **A permission that shows people something they would not expect**, such as contacts, the microphone or the place in the background, is not to go in
  by itself, since a library could bring it. It takes a line in `native.config.ts`, for a plugin's as for ours. Ours name it as `sensitive` in
  `about.ts`, and `checkSensitive` stops the build. So far that is only `location-hidden`.
- **One question at a time** (`AppScreen.ask`). Android turns down a second question while the first is on the screen, as if the person had
  said no. So the others wait, and those that ask the same get the same answer.
- **The exact place is asked for again** when the app first wants it from someone who allowed the rough one (`AppScreen.hasAsked`). Whoever keeps
  the rough one is not asked a third time.

## Plugins

An app's own native code, or a package's ([how to write one](../../docs/native/plugins.md)). It is one more API, `plugins`
([apis/plugins/](../../packages/universal/apis/plugins)), whose host side has the app's classes in it.

- **Found by its import.** As the bundler reads the app's modules, [native-plugins.ts](../../packages/universal/src/build/native-plugins.ts)
  marks the name in each `hostPlugin('torch')` and notes its file. The names left in the finished code are the plugins the app
  uses, so one that nothing calls leaves nothing behind. Its folders are beside that file, or at the root of its package.
- **On Android each is a Gradle module** ([android-plugins.ts](../../packages/universal/src/android/android-plugins.ts)), so Android merges
  its manifest, keeps its resources apart and builds Kotlin. It may bring no Gradle file, which would run on the developer's PC.
- **It cannot make the page stutter.** Each runs on a thread of its own ([PluginRunner.java](../../packages/universal/apis/plugins/android/plugin/PluginRunner.java)).
  Only `isHere()` runs as the app starts, and is named in the log past 5 ms.
- **Only marked methods open to the page**: `@FromPage`, and `fromPage` on the desktop, whose classes are bundled to `plugins.mjs`
  beside the app and run in Lynxtron's own process.
- **Permissions come from the code, with no XML**: the build reads the names in a plugin's Java and Kotlin (`permissionsInCode`) and puts
  them in the app. One that Android does not give by itself also needs a line in `native.config.ts` (`android.permissions`). That is checked
  before Gradle runs, and again on the manifest Android merged, since a library can bring one too.
- **A call always ends.** What a method goes on with after `ask` or `startActivity` still belongs to its call, so an error there rejects it
  (`goOn`). When Android refuses for want of a permission that the code never named, the error ends with the line to add (`lacking`).
- **Under `--watch`** a change of its native code installs the app again (`androidParts`).

Checks: `tests/native-plugins.test.ts`, `tests/lynx/plugins.test.ts`, and the app `tests/fixtures/plugins`, which the desktop's smoke
check opens. On a phone (2026-12-30) its calls, errors, events and the torch worked. Not built: a plugin that draws in the page, and the
iPhone's side.

## News from the server

It is the web's own push in its form without a service worker (declarative Web Push): the message says by itself what to show and which page
a press opens. [The guide](../../docs/native/push.md) is for an app's developer. How it works:

```text
page                          phone                                     server
pushManager.subscribe() ──▶ PushApi ─▶ GooglePush ─▶ Play services
                              keeps keys, gives an address  ──────────▶ saves it
                            PushReceiver ◀── Google ◀────────────────── sendPush()
                              opens the message, shows it, app closed
```

- **No Firebase** ([GooglePush.java](../../packages/universal/apis/push/android/GooglePush.java)). The app asks Play services itself for a token
  with the server's public key as its sender, as Chrome does for a site. `https://fcm.googleapis.com/fcm/send/<token>` then takes standard
  messages (RFC 8030, 8291, 8292) from who has the private key. So the server's code is one for phones and browsers, and nobody needs an
  account. This way in is not in Google's documents. Chrome and the UnifiedPush library rest on it, so it will hardly go without notice.
- **Only the phone can read a message.** Its private key is in a file that Android's backups leave out
  ([PushSubscription.java](../../packages/universal/apis/push/android/PushSubscription.java)). A copy on another phone would have an address that
  leads to the first.
- **A message starts none of Lynx.** Android starts the app's process for [PushReceiver.java](../../packages/universal/apis/push/android/PushReceiver.java)
  alone, and `AuwlaApplication.startLynx` waits for a screen. On the emulator it took 0.4 s and 9 MB from there to the notification.
- **A plugin may take a message in place of its notification** (`Plugin.onPush`), for an alert that has to ring. `sendPush` carries `data` for it to
  look at. The build names the plugins whose code has an `onPush` in `PushPlugins.java` (`writePushPlugins`), and
  [PushTaker.java](../../packages/universal/apis/plugins/android/plugin/PushTaker.java) asks each in turn, in a new object without a screen, as the app may
  be closed. An error, or five seconds without an answer, is a no: the notification is shown. Once the time is up it asks no other plugin,
  which would begin to ring beside that notification. The plugin gets the opened message, never the keys.
- **`navigate`** is a path, or an address below the app's own server, for one of its pages (`AppScreen.opening`). Any other `https` address
  opens the browser.
- **A button takes its notification away** in `AppScreen.opened`, as Android does so only for a press beside it.
- **The page gives the address again at each start** (`getSubscription`), as Google may change it. `PushReceiver` keeps a new one.
- **`sendPush`** ([push/](../../packages/server/src/push)) needs `fetch` and WebCrypto only, so it runs on Bun, Node and Workers. A person's page
  gives the address, so it refuses what is no public `https` name and follows no redirect.

Checked on an emulator with Google Play (Android 16, 2026-12-30): with the app open, behind, closed, and after a restart of the phone without
opening it; `tag`, `renotify` and buttons; other keys (403), an address of nobody and an ended one (`gone`). The guide's `Bell` too (2026-12-31): its
alarm began to ring with the app ended and the screen off, and stopped at a press, which opened the alert, and at `stopRinging()`. Not tried: a phone without Google
Play, and Safari. Not built: the iPhone (APNs), the desktop, and browsers without `window.pushManager`, which need a small service worker.

Links out of the app are not looked for: an address often comes from data, and opening one takes a few
lines and no permission.

## The place while the app is hidden

`watchPosition(…, { whileHidden: 'Ama can see where you are.' })`. The web has no name for it, so this is an option of ours, which browsers
ignore. It is an API of its own, [apis/location-hidden/](../../packages/universal/apis/location-hidden), so an app without it has no service and
none of its permissions.

- **`LocationApi` finds the places as ever.** What is added is a foreground service of the kind `location` that does nothing itself
  ([HiddenLocationService.java](../../packages/universal/apis/location-hidden/android/HiddenLocationService.java)). While it is there, Android
  gives a hidden app the place and the network, in its deepest sleep too, and does not end it. It must show the person a notification.
- **No `ACCESS_BACKGROUND_LOCATION`.** That one is for an app that begins while nobody uses it, and a person has to allow it in the settings.
  A service that began with the app on the screen needs only the permission for the place.
- **The phone stays awake for 10 seconds after each place**, or it would sleep again before the page has sent it anywhere.
- **It ends with the page.** The code that hears the places is the page's, so nothing is left to do once the person swipes the app away.
- Tried on Android 16: with the app in front, behind another, the screen off, and `dumpsys deviceidle force-idle`. Each place reached a server.

## Links that open the app

`links: ['/alert/:id']` in `native.config.ts`. No API of the page: a setting, and what the build writes from it
([app-links.ts](../../packages/universal/src/android/app-links.ts)). [The guide](../../docs/native/links.md) is for an app's developer.

- **They come in at a screen of their own** ([LinkScreen.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/LinkScreen.java)),
  which shows nothing and opens the app as a notification does (`AppScreen.opening`). On the app's own screen each link started a second app
  over the first: four links, four apps in one task. `launchMode="singleTask"` cures that too, but then the app's icon closes a camera or a
  file picker that the app has opened.
- **A filter for each website**, as Android mixes the paths and hosts within one.
- **`:id` is `..*`**, which reaches over a slash. `pathAdvancedPattern` can stop there, from Android 12 on only.
- **The website's address alone has an empty path** for Android, so `/` is written twice.
- **The release prints `assetlinks.json`** with the fingerprint of its key. Google Play signs with another one.
- **`/.well-known/`** is the one name with a dot that the built server serves ([assets.ts](../../packages/adapters/src/assets.ts)).

Tried on an emulator (Android 16, 2026-12-30), with the links allowed by `pm set-app-links`: from Chrome and from `adb`, the app open, behind,
swiped away and stopped; a query and a fragment; an address with two slashes; a page not named, which Chrome opens. Not tried: a website that
Android has checked itself, and Android older than 16.

## The device's state and cookies

These need no call to the host, so every app has them.

- **The state** is `{ online, visible, dark, languages }`. The host puts it in the page's start data, and
  sends all of it again when any part changes. [host-news.ts](../../packages/universal/lynx/window/host-news.ts)
  sends the web's events for what changed, and [navigator.ts](../../packages/universal/lynx/window/navigator.ts) and its
  neighbors make the web's names of it. On Android it comes from
  [Device.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Device.java), on the
  desktop from [device.js](../../packages/universal/desktop/device.js).
- **[`window` and `document`](window.md) are real**, so `@auwla/data`'s live connections hear `visibilitychange`
  as in a browser, and reconnect as the app comes back.
- **`@media`** is read by Lynx's engine, with the option `enableCSSRule` (Lynx 4.0). Android tells the
  engine of the dark look (`LynxView.updateColorScheme`). Lynxtron has no such call, so a
  build for the desktop turns those rules into ones for a class of the page
  ([css-queries.ts](../../packages/universal/src/css/css-queries.ts)). The host reads the PC's setting before the
  page starts, when the window comes to the front, and once a minute
  ([device.js](../../packages/universal/desktop/device.js)).
- **The page's size** comes from the page itself: its `layoutchange` event (`page.ts`). Lynx applies
  `@media` for a new width only when an element's classes are set again, so the page does that for the
  whole tree when its width changes (`NativeNode.restyle`).
- **Cookies** are the host's: [Cookies.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Cookies.java)
  for OkHttp, and [cookies.js](../../packages/universal/desktop/cookies.js), which also follows redirects one
  at a time, as Node's `fetch` hides the cookies set on them. Each request says which it may use
  (`cookies` in its message, from `credentials`). Only cookies with a lifetime are written to a file, on
  Android one that the phone's backups leave out.
- **`document.cookie`** answers at once, so the page has a copy of the cookies it may read
  ([document-cookie.ts](../../packages/universal/lynx/saved/document-cookie.ts)): from its start data, and from the host again when a
  server sets or removes one. What it writes counts in its copy at once and goes to the host, which has the last word.
  The host never gives it a cookie marked `HttpOnly`, and takes no such one from it. On the desktop both sides use
  [cookie-rules.js](../../packages/universal/desktop/cookie-rules.js); on Android the host has OkHttp's rules. Only an app
  that names `document.cookie` gets the page's part.

## Next: what makes an app feel native

| What | What the app writes | Notes |
| --- | --- | --- |
| Keep a secret | `secrets.get()`, `secrets.set()` | A module. The phone's keystore; a browser has nothing as safe, so it says it can't. |
| Dates and times to pick | `<DateInput>` | A component: each system has its own picker. |

## Later

**What people ask for often is built in, as plain JavaScript** (the user, 2026-12-30): an app's developer writes the web's own name, as with
`navigator.geolocation`, and no Java. An app that doesn't use one has nothing of it, so there may be many. A plugin is the way out for what
no other app needs, such as a company's card reader.

Most have a name on the web already:

| What | What the app writes | Permission on Android |
| --- | --- | --- |
| Which way the phone is held, and its movements | `deviceorientation`, `devicemotion`, `screen.orientation` | none |
| Scan a code | `BarcodeDetector` | none for a photo |
| Camera, torch and microphone in the page | `navigator.mediaDevices.getUserMedia()`, `MediaRecorder`, a track's `torch` | the person is asked |
| Speak and listen | `speechSynthesis`, `SpeechRecognition` | asked for listening |
| NFC | `NDEFReader` | given |
| Bluetooth | `navigator.bluetooth` | the person is asked |

Without a name there, each a small module: a local database, calendars, payments, work in the background, home screen widgets.

## Order

[WebGL](./webgl.md) is done on Android. Next is the table above, from the top. A map library also needs a `Worker`.

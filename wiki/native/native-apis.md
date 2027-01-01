# Native APIs

What an app asks of the phone or the PC. The [guide](../../docs/native/device-apis.md) lists what there is on each platform and how to write it.

## The rule

- **Where the web has an API, that is the API.** An app calls `navigator.share()`, and the native target makes it work. Code written for a
  browser then runs as it is.
- **Where the web has none, or a poor one, it is a small module of `@auwla/universal`**, as `unlock` is.
- **Every one can be asked whether it is there** (`'share' in navigator`), before an app shows a button. The host names what it has in the
  page's start data, and the page adds only that.
- **What people ask for often is built in**, so that nobody writes Java for it. An app that doesn't use one has nothing of it, so there may be
  many. A plugin is the way out for what no other app needs.

## How it works

```text
main thread            background thread         host
navigator.share() ── host-call ──▶ serveHostCalls() ──▶ HostCalls.java, HostCalls.swift, desktop/host-calls.js
                  ◀─ host-answer ─
```

Each API has a folder in `apis/`:

| | |
| --- | --- |
| `about.ts` | How the build finds that an app uses it, and what Android needs for it |
| `page.ts` | The web's API, made of numbered calls (`lynx/host/host-calls.ts`) |
| `app.ts` | The module an app imports, where the web has no name for it: `pickFiles`, `unlock`, `openSettings` |
| `android/`, `ios/` | The class that answers the calls on a phone, with its resources and its part of the manifest |
| `desktop.js` | The desktop's answers, where a PC can do it |

To add one, make its folder and name it in `apis/index.ts`, and in `desktop/host-calls.js` if it has a `desktop.js`. A test tells of one left
out. What Android has and the iPhone lacks goes in `ios/compared.ts`.

- **What takes a while**, such as a permission or the camera, is answered to the app's screen. `AppScreen.java` hands each answer to the API
  that asked. What an API tells by itself, such as a new place, comes as a `host-event`.
- **What the host says becomes JavaScript's own** where it enters the page (`ownData`).
- **An app has only what it uses** ([how](build.md#only-what-an-app-uses)). `leaveOut` in `native.config.ts` drops one that a library mentions
  and the app does not want.
- **An app can be opened at one of its pages** with an intent that has `dev.auwla.open` (`AppScreen.opening`). One that was closed starts there
  with its first page behind it, one that runs goes there. What comes while the page is still starting is kept until it has.
- Types that `lib.dom` lacks are in `packages/compiler/src/web-types.ts`.

## Permissions

**An app writes none down.** Each API's `about.ts` names the Android permissions it needs, and the build puts in those of the APIs it found. A
person is asked at the first use.

- **Some uses need more.** `permissionsWhen` names a permission with the pattern of the code that needs it: `ACCESS_FINE_LOCATION` only goes in
  with an `enableHighAccuracy` that is not a plain `false`. It errs towards having it.
- **The build says where each comes from** (`permissionLines`): the app's files, or a library.
- **One that would surprise people**, such as contacts, the microphone or the place in the background, takes a line in `native.config.ts`, since
  a library could bring it. Ours are named `sensitive` in `about.ts`, and `checkSensitive` stops the build.
- **What the person said** is `AppScreen.stateOf`. Android tells only whether it is allowed, and whether a second question should be
  explained, so the app keeps that there was a first no. A question put away without an answer stays `prompt`.
- **It can change while the app is open**, so the page asks the host again as the app comes back to the front.
- **One question at a time** (`AppScreen.ask`). Android turns down a second question while the first is on the screen, as if the person had said no.
- **The exact place is asked for again** when the app first wants it from someone who allowed the rough one, and not a third time.

## Plugins

An app's own native code, or a package's ([guide](../../docs/native/plugins.md)). It is one more API, `apis/plugins/`, whose host side has the
app's classes in it.

- **Found by its import.** `native-plugins.ts` marks the name in each `hostPlugin('torch')` and notes its file. The names left in the finished
  code are the plugins the app uses. Its folders are beside that file, or at the root of its package.
- **On Android each is a Gradle module** (`android-plugins.ts`), so Android merges its manifest and builds Kotlin. It may bring no Gradle file,
  which would run on the developer's PC.
- **It cannot make the page stutter.** Each runs on a thread of its own (`PluginRunner.java`).
- **Only marked methods open to the page**: `@FromPage`, and `fromPage` on the desktop.
- **Permissions come from the code, with no XML**: the build reads the names in a plugin's Java and Kotlin. One that Android does not give by
  itself also needs a line in `native.config.ts`. That is checked before Gradle runs, and again on the manifest Android merged.
- **A call always ends.** What a method goes on with after `ask` or `startActivity` still belongs to its call, so an error there rejects it.

Not built: a plugin that draws in the page, and the iPhone's side.

## News from the server

The web's own push in its form without a service worker: the message says by itself what to show and which page a press opens
([guide](../../docs/native/push.md)).

```text
page                          phone                                     server
pushManager.subscribe() ──▶ PushApi ─▶ GooglePush ─▶ Play services
                              keeps keys, gives an address  ──────────▶ saves it
                            PushReceiver ◀── Google ◀────────────────── sendPush()
                              opens the message, shows it, app closed
```

- **No Firebase** (`GooglePush.java`). The app asks Play services itself for a token with the server's public key as its sender, as Chrome does
  for a site. Standard messages (RFC 8030, 8291, 8292) then reach it, so the server's code is one for phones and browsers. This way in is not
  in Google's documents, and Chrome rests on it.
- **Only the phone can read a message.** Its private key is in a file that Android's backups leave out.
- **A message starts none of Lynx.** Android starts the app's process for `PushReceiver.java` alone.
- **A plugin may take a message in place of its notification** (`Plugin.onPush`), for an alert that has to ring. `PushTaker.java` asks each that has
  one. An error, or five seconds without an answer, is a no, and then it asks no other.
- **`navigate`** is a path, or an address below the app's own server. Any other `https` address opens the browser.
- **The page gives the address again at each start**, as Google may change it.
- **`sendPush`** (`packages/server/src/push/`) needs `fetch` and WebCrypto only. A person's page gives the address, so it refuses what is no
  public `https` name and follows no redirect.

Not built: the iPhone (APNs), the desktop, and browsers without `window.pushManager`. Not tried: a phone without Google Play, and Safari.

## The place while the app is hidden

`watchPosition(…, { whileHidden: 'Ama can see where you are.' })`, an option of ours that browsers ignore, and an API of its own
(`apis/location-hidden/`).

- **A foreground service that does nothing itself** (`HiddenLocationService.java`) has Android give a hidden app the place and the network. It
  must show the person a notification.
- **No `ACCESS_BACKGROUND_LOCATION`**: a service that began with the app on the screen needs only the permission for the place.
- **The phone stays awake for 10 seconds after each place**, or it would sleep before the page has sent it.
- **It ends with the page**, whose code hears the places.

## Links that open the app

`links: ['/alert/:id']` in `native.config.ts`, and what the build writes from it (`app-links.ts`, [guide](../../docs/native/links.md)).

- **They come in at a screen of their own** (`LinkScreen.java`), which shows nothing and opens the app as a notification does. On the app's own
  screen each link started a second app over the first. `launchMode="singleTask"` cures that too, but then the app's icon closes a camera or a
  file picker that the app has opened.
- **A filter for each website**, as Android mixes the paths and hosts within one. `:id` is `..*`, which reaches over a slash.
- **The release prints `assetlinks.json`** with the fingerprint of its key. Google Play signs with another one.
- `/.well-known/` is the one name with a dot that the built server serves (`packages/adapters/src/assets.ts`).

Not tried: a website that Android has checked itself, and Android older than 16.

## The device's state and cookies

These need no call to the host, so every app has them.

- **The state** is `{ online, visible, dark, languages, … }` in the page's start data, sent again when any part changes. `host-news.ts` sends the
  web's events for what changed. It comes from `Device.java`, `Device.swift` or `desktop/device.js`.
- **The dark look.** Android tells Lynx's engine of it. Lynxtron has no such call, so a build for the desktop turns those rules into ones for a
  class of the page (`css-queries.ts`).
- **The page's size** comes from its own `layoutchange`.
- **Cookies** are the host's. Only those with a lifetime are written to a file. `document.cookie` answers from a copy in the page
  (`document-cookie.ts`), which the host renews when a server sets one. The host never gives the page a cookie marked `HttpOnly`, and takes no
  such one from it.

## Later

| What | What the app writes | Permission on Android |
| --- | --- | --- |
| Which way the phone is held, and its movements | `deviceorientation`, `devicemotion`, `screen.orientation` | none |
| Scan a code | `BarcodeDetector` | none for a photo |
| Camera, torch and microphone in the page | `navigator.mediaDevices.getUserMedia()`, `MediaRecorder`, a track's `torch` | the person is asked |
| Speak and listen | `speechSynthesis`, `SpeechRecognition` | asked for listening |
| NFC | `NDEFReader` | given |
| Bluetooth | `navigator.bluetooth` | the person is asked |
| Keep a secret | `secrets.get()`, `secrets.set()`, a module: the phone's keystore | none |
| Dates and times to pick | a field with the system's own picker | none |

In that order. Without a name on the web, each a small module: a local database, calendars, payments, work in the background, home screen
widgets. A map library also needs a `Worker`.

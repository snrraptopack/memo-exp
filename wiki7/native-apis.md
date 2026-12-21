# Native APIs

What a phone or a PC can do besides drawing the page, and what an Auwla app will write to use it.
The first table is built; the rest is a plan.

## The rule

**Where the web has an API, that is the API.** An app calls `navigator.share()`, and the native target
makes it work. Code written for the browser then runs as it is, there is nothing new to learn, and
the browser's own documentation applies.

**Where the web has none, or a poor one, it is a small module of `@auwla/universal`**, as `storage`
is. It works on every target, and says so where a target can't do it.

**Every one can be asked whether it is there.** A desktop has no vibration and a browser may refuse
the clipboard, so an app checks (`'share' in navigator`) before it shows a button.

## What works now

| What | What the app writes |
| --- | --- |
| Requests and live data | `fetch`, `WebSocket`, server functions |
| Saved values | `storage` |
| Navigation and the phone's back button | the router |
| Screen edges | `env(safe-area-inset-top)` |
| Scrolling and focus | a `ref`: `scrollTo()`, `focus()`, `blur()` |
| The desktop's title and menus | `<head>` |
| Copy and paste | `navigator.clipboard.writeText()`, `readText()` |
| Share, on a phone | `navigator.share({ title, text, url })` |
| Vibration, on a phone | `navigator.vibrate(10)` |
| Links out of the app | `<a href="https://…">`, `tel:`, `mailto:`, `location.assign()` |

## How it works

```text
main thread            background thread         host
navigator.share() ── host-call ──▶ serveHostCalls() ──▶ HostCalls.java, or hosts/host-calls.js
                  ◀─ host-answer ─
```

- **The page's side** of each is in [lynx/apis/](../packages/universal/lynx/apis), which makes the
  web's API of numbered calls ([host-calls.ts](../packages/universal/lynx/apis/host-calls.ts)).
- **Android's side** is a class in [android-apis/](../packages/universal/android-apis), and the
  desktop's a few lines in [host-calls.js](../packages/universal/hosts/host-calls.js).
- **The host names what it has** in the page's start data, and the page adds only that to `navigator`.
  So `'share' in navigator` is true on a phone and false on the desktop.

**An app has only what it uses.** The build bundles the app, then looks in the finished code, its
libraries' included, for each API ([native-apis.ts](../packages/universal/src/native-apis.ts)). If it
finds any, it bundles once more with those. `auwla android` then copies only their Java into the app's
project, and writes only their permissions into its manifest. `leaveOut` in `native.config.ts` drops
one that a library mentions and the app does not want.

Links out of the app are not looked for: an address often comes from data, and opening one takes a few
lines and no permission.

## First: what almost every app needs

| What | What the app writes | On Android | On the desktop |
| --- | --- | --- | --- |
| Links that open the app | the router: `https://yourapp.com/r/…` opens `/r/…` | app links | a protocol of its own |
| Online or not | `navigator.onLine`, `online`, `offline` | `ConnectivityManager` | Node |
| The app in front or behind | `document.visibilityState`, `visibilitychange` | the activity's life cycle | the window's focus |
| Dark mode | `@media (prefers-color-scheme: dark)`, `matchMedia` | the system's setting | the system's setting |
| Language | `navigator.language`, `Intl` | the system's locale | the system's locale |
| Sign-in cookies | nothing: `Set-Cookie` works | a cookie jar | a cookie jar |

## Next: what makes an app feel native

| What | What the app writes | Notes |
| --- | --- | --- |
| Pick a photo or a file | `pickFiles({ accept, multiple })` | A module: `<input type="file">` is a web element. Gives the web's `File`s, which server functions take. |
| Take a photo | `takePhoto()` | A module, over the phone's own camera app. It needs no camera permission. |
| Notifications from the app | `new Notification(title, { body })` | Android asks the person first. |
| Notifications from the server | `push.subscribe()` | The largest one here: Android's go through Google's Firebase, which needs an account and a key per app. |
| Where the person is | `navigator.geolocation` | Asks the person first. |
| Keep a secret | `secrets.get()`, `secrets.set()` | A module. The phone's keystore; a browser has nothing as safe, so it says it can't. |
| Dates and times to pick | `<DateInput>` | A component: each system has its own picker. |
| Longer text | `<TextArea>` | A component: `TextInput` is one line. |
| Long lists | `<List>` | A component that keeps only the rows on the screen. |
| Dialogs and sheets | `<Dialog>` | A component, closed by the back button. |

## Later

Fingerprint and face unlock, recording and playing sound, video, a camera inside the page, a local
database, contacts, calendars, Bluetooth, NFC, sensors, maps, payments, work in the background, and
home screen widgets.

These are many, and few apps need any one of them. So they should be plugins, which need a way to
write one first:

## Plugins

A package, or a folder of the app, holds the Android and desktop code with its TypeScript side, and
`native.config.ts` turns it on. It needs:

1. The calls and answers above, open to names of its own.
2. A place for a plugin's Java, its Android libraries and its permissions in the project
   `auwla android` builds.
3. Asking the person for a permission, once, when it is first needed.

The app's own APIs are built on the same three, so that they are tried before anyone else depends on
them.

## Order

1. Cookies, online and offline, visibility, dark mode, language.
2. Links that open the app.
3. Photos and files, with permissions.
4. Local notifications, then push.
5. Plugins for other people to write.

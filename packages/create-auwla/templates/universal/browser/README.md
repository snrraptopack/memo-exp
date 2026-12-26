# auwla-app

A universal [Auwla](https://github.com/amiheretheophilus/auwla) app: the same app runs in a
browser, in a desktop window and on a phone.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the app into `dist/`: static files any host can serve, and the native app, `dist/native/app.bundle`. |
| `npm run preview` | Serves the built `dist/` locally. |
| `npm run desktop` | Builds the app and opens it in a desktop window. |
| `npm run phone` | Builds the app and shows a QR code; scan it with Lynx Explorer on a phone on the same Wi-Fi. |
| `npm run android` | Builds the app as an Android app of its own (an APK), and opens it on the phone connected by USB. |
| `npx auwla android --watch` | The same, and shows each change in the app as you save it. |

The desktop window is Lynxtron's (`@lynx-js/lynxtron`, a development dependency). It sets up its
desktop runtime when it is installed, or on the first `npm run desktop` when the install skipped
its setup script (Bun does unless the package is trusted). For a phone, install Lynx Explorer
(https://lynxjs.org/guide/start/quick-start.html).

`npm run android` needs a JDK (Java 17 to 24) and Google's Android tools, not Android Studio.
The first run offers to install the tools, in your own folder.

## Release the Android app

1. In `native.config.ts`, give the app its `id`, `version` and `icon`.
2. `npx auwla android --release` offers to make the key your releases are signed with, the first
   time. Keep a copy of it somewhere safe: every update needs the same key.
3. It writes `dist/auwla-app.aab` for Google Play, and an APK to try on
   a phone first.

## Files

- `src/App.auwla`: the app, written with the universal components (`View`, `Text`, `TextInput`,
  `ScrollView`, `Image`), which each target draws with its own elements. It saves its tasks in
  `localStorage`, which is a file of the app's own on the desktop and a phone.
- `src/main.ts`: mounts it into `<div id="root">` in `index.html`.
- `native.config.ts`: the native app's name, id, version, icon and colors.
- `vite.config.ts`: `universal: true` builds the native app beside the web one.

To add a server, with server functions and live data on every target, start from the universal
full-stack template with `npx auwla-create@latest --template universal-fullstack`.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.

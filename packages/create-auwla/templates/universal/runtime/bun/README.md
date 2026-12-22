# auwla-app

A universal full-stack [Auwla](https://github.com/amiheretheophilus/auwla) app: the same app runs
in a browser, in a desktop window and on a phone, and its server runs on Bun.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server on Bun; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the app into `dist/`, with the native app in `dist/native/app.bundle`. |
| `npm run preview` | Runs the build locally through `auwla start`. |
| `npm run start` | Runs `dist/server.js` on Bun with production dependencies. |
| `npm run desktop` | Builds the app, starts its server and opens the app in a desktop window. |
| `npm run phone` | Builds the app, starts its server and shows a QR code; scan it with Lynx Explorer on a phone on the same Wi-Fi. |
| `npm run android` | Builds the app as an Android app of its own (an APK), and opens it on the phone connected by USB; the app uses the server this starts on your PC, through the cable. |
| `npx auwla android --watch` | The same, and shows each change in the app as you save it. |

While `npm run desktop` or `npm run phone` runs, the server they started answers a browser too, at
the address they print: a note added on one screen shows on every other.

The desktop window is Lynxtron's (`@lynx-js/lynxtron`, a development dependency). It sets up its
desktop runtime when it is installed, or on the first `npm run desktop` when the install skipped
its setup script (Bun does unless the package is trusted). For a phone, install Lynx Explorer
(https://lynxjs.org/guide/start/quick-start.html).

`npm run android` needs a JDK (Java 17 to 24) and Google's Android tools, not Android Studio.
The first run offers to install the tools, in your own folder.
`npx auwla android --server <url>` builds the app for a server you have deployed, so it works
without the cable.

To deploy the server, copy `dist/`, `package.json` and your lockfile (`bun.lock`) to a machine with
Bun, install the dependencies at the versions you tested (`bun install --production --frozen-lockfile`),
and run `npm run start`. It serves the pages, the server functions and the browser's files.

## Release the Android app

1. Deploy the server, and name it in `native.config.ts`: `server: 'https://…'`. Running the app
   from your PC still uses the server there; only a release uses this one.
2. Give the app its `id`, `version` and `icon` there too.
3. `npx auwla android --release` offers to make the key your releases are signed with, the first
   time. Keep a copy of it somewhere safe: every update needs the same key.
4. It writes `dist/auwla-app.aab` for Google Play, and an APK to try on
   a phone first.

## Files

- `src/App.auwla`: the app, written with the universal components (`View`, `Text`, `TextInput`,
  `ScrollView`, `Image`), which each target draws with its own elements. In a browser the server
  renders it first; the desktop and phone apps draw it themselves and ask the server for the notes.
- `src/main.ts`: the browser's entry.
- `server.ts`: the server. It renders the app and answers its server functions.
- `server/functions/notes.ts`: server functions. The app imports them from `#server-functions/notes`.
- `server/services/notes.ts`: where the notes are kept. They are in memory, so they are gone when the
  server restarts; return your database client from this service instead (Bun has `bun:sqlite`).
- `server/define.ts`: creates server functions, services and middleware.
- `native.config.ts`: the native app's name, id, version, icon, colors and deployed server.
- `vite.config.ts`: `universal: true` builds the native app beside the web one.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.

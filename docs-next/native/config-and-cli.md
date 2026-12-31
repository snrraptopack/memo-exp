# Configuration, CLI & Troubleshooting

Complete reference for `native.config.ts`, native CLI commands, current experimental limits, and debugging. For web/server CLI and Vite options, see [CLI reference](../reference/cli.md) and [Vite plugin reference](../reference/vite-plugin.md).

---

## `native.config.ts` (`@auwla/universal/config`)

Place `native.config.ts` beside `vite.config.ts`. Both the file and every field are optional during development; a store release requires `id` (and `server` for full-stack apps).

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  id: 'com.yourcompany.myapp',
  version: '1.0.0',
  icon: './icon.png',
  server: {
    development: 'https://staging.yourapp.com',
    release: 'https://api.yourapp.com',
  },
  links: ['https://yourapp.com/alert/:id'],
  background: { light: '#ffffff', dark: '#18181b' },
  edgeToEdge: false,
  keepData: true,
  leaveOut: ['vibrate'],
  reasons: {
    location: 'To show nearby places.',
    notification: 'To alert you when new messages arrive.',
    files: 'To take a picture for your profile.',
    unlock: 'To see that it is you.',
  },
  android: {
    versionCode: 1000000,
  },
});
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `name` | `string` | `package.json` name | App name under the launcher icon and initial desktop window title |
| `id` | `string` | `dev.auwla.app.<name>` | Permanent reverse-domain store ID (`com.company.app`); required for `--release` and cannot change once published |
| `version` | `string` | `'1.0.0'` | Semver string (`major.minor.patch`); bump for each store update |
| `icon` | `string` | Auwla icon | Path to a square PNG (≥ 512×512); keep important artwork away from corners for circular icon masks |
| `server` | `string \| { development?: string; release?: string }` | Local PC server in dev | Server URL for native requests and server functions. A single string applies to `--release` only; `--server <url>` overrides both |
| `links` | `readonly string[]` | `[]` | Your pages that [a link of the web opens in the app](./links.md), written as your routes are: `['/alert/:id', '/invite/*']`. They are on `server`'s website; write a whole `https://` address for another one |
| `background` | `string \| { light: string; dark: string }` | `'#ffffff'` | Launch splash & system bar backdrop (`#rrggbb`). Provide `{ light, dark }` for dark-mode apps |
| `edgeToEdge` | `boolean` | `false` | Draw behind status and navigation bars (use `env(safe-area-inset-*)` in CSS; ignored if `safe-area-inset-top` is never referenced) |
| `keepData` | `boolean \| { version: number }` | `true` | Persist last read server data and keep up to 5 visited pages alive for instant back navigation and offline startup. The data survives an update of the app; raise `version` when its [shape changes](./routing-and-data.md#when-you-update-your-app) |
| `leaveOut` | `readonly string[]` | auto-detected | Native API names to strip even if referenced by a dependency (`clipboard`, `share`, `vibrate`, `location`, `location-hidden`, `notification`, `permissions`, `files`, `unlock`, `locales`, `random`, `download`, `pictures`, `letters`, `contacts`, `wakelock`, `battery`) |
| `plugins` | `readonly string[]` | `[]` | npm packages that may bring [native code of their own](./plugins.md). Plugins in your app's own folder need no line |
| `reasons` | `{ location?: string; notification?: string; files?: string; unlock?: string; [plugin: string]: string }` | none | Why the app asks, in a sentence the person reads. Android shows it before asking again someone who said no. An iPhone shows it [with the question](./running-and-publishing.md#say-why-the-app-asks): `files` for the camera and `unlock` for Face ID are only for an iPhone, and `notification` only for Android. For a [plugin](./plugins.md#when-the-person-says-no), under its name |
| `desktop` | `{ width?: number; height?: number; minWidth?: number; minHeight?: number; titleBar?: 'system' \| 'none' }` | `{ width: 480, height: 720, titleBar: 'system' }` | [The window on a computer](./desktop.md#the-size-of-the-window): the size of its page as it opens, the smallest it can be made, and whether your page [draws its own title bar](./desktop.md#your-own-title-bar) |
| `android.permissions` | `readonly string[]` | `[]` | Android permissions your [plugins](./plugins.md#permissions) may have that people are asked for, such as `['READ_CONTACTS']`, and `'FOREGROUND_SERVICE_LOCATION'` for [the location while the screen is off](./device-apis.md#while-the-screen-is-off). The build stops at one that is missing here |
| `android.versionCode` | `number` | derived from `version` | Integer version code for Google Play (`1.4.0` → `1004000`) |
| `ios.team` | `string` | none | The Team ID of your Apple developer account, such as `'A1B2C3D4E5'`, with which Xcode signs the app for a real iPhone. The simulator needs none |

> **Security:** Never place API keys, database secrets, or signing passwords in `native.config.ts`. Everything in this file is compiled into the client app bundle. See [Security](../security.md).

---

## Native CLI commands

All commands run `auwla build` first and automatically start your app's local server when present (unless `--server` is given).

| Command | Purpose |
| --- | --- |
| `npx auwla desktop` | Build and open the app in a Lynxtron desktop window |
| `npx auwla desktop --release` | Build [an installer for other people](./desktop.md#give-the-app-to-other-people), for the system you run it on, in `dist/` |
| `npx auwla android` | Build the Android APK, install it on a USB phone or emulator, and launch it |
| `npx auwla android --watch` | Install once, then push live updates to the phone on every file save |
| `npx auwla android --release` | Build signed release `dist/<name>-release.apk` and `dist/<name>.aab` |
| `npx auwla ios` | On a Mac: build the iPhone app and [open it in the simulator](./running-and-publishing.md#in-an-iphone-simulator-npx-auwla-ios) |
| `npx auwla phone` | Serve the native bundle over Wi-Fi with a QR code for Lynx Explorer |
| `npx auwla push-keys` | Print a pair of keys for [sending news from your server](./push.md). It builds nothing |

### Flags

| Flag | Commands | Description |
| --- | --- | --- |
| `--watch` | `android` | Watch source files and live-update the connected phone/emulator |
| `--release` | `android`, `desktop` | Build what other people install: a signed APK and Play Store AAB, or an installer for a computer |
| `--server <url>` | `desktop`, `android`, `ios` | Point the native app at a remote server instead of starting a local one |
| `--port <number>` | `desktop`, `android`, `ios`, `phone` | Port for the local server (default `3001`) |
| `--ip <address>` | `phone` | Network interface IP shown in the QR code when your PC has multiple addresses |
| `--log-network` | `android`, `phone` | Log every HTTP request and failure to the device log |
| `--config <path>` | all | Path to `vite.config.ts` if not in the current directory |

---

## Current gaps

Most of the web platform already works natively. This short table covers the **few things** not supported yet and the practical workaround for each (for core framework limits, see [What Auwla doesn't do yet](../limits.md)):

| Area | Current limitation | Workaround |
| --- | --- | --- |
| Platforms | `auwla ios` opens the app in a simulator, with no App Store release yet; a desktop app isn't signed and doesn't update itself, and [its installer](./desktop.md#give-the-app-to-other-people) has been tried on Windows only | Ship the web app for iOS users today |
| Dynamic imports | Computed `import(variablePath)` fails to bundle | Use literal paths: `import('./feature')` |
| Device APIs | No file sharing yet; no [links that open the app](./links.md) and no [news from your server](./push.md) on desktop | Text/URL `navigator.share` on Android; local `Notification` while running on desktop |
| Layout & HTML | `<table>` stacks vertically; no `float`, `columns`, `subgrid`, or page-level `scroll-snap-type` | Use CSS Grid/Flexbox; put `scroll-snap-type` on an `overflow: auto` container |
| CSS effects | No `mix-blend-mode`, `@starting-style`, `border-image`, `perspective`, `::first-letter`, `counter()`, or runtime `document.head.append(style)` | Use `@keyframes`, imported CSS files, explicit `<span>` / `<ol>`, and `backdrop-filter: blur()` on Android |
| Media | `<video>`, `<audio>`, and `<iframe>` are empty on desktop (they work on Android and the iPhone); no built-in `controls`; no local bundled video files; no `MediaRecorder` / `AudioContext` / WebRTC | Build custom play/pause controls with a `ref`; host video over HTTPS |
| Canvas & SVG | No WebGL on desktop ([Android has it](./ui-and-styling.md#webgl-and-threejs)), no canvas `filter` or `drawImage(video \| svg)`, and no `<textPath>` | Use 2D canvas (`shadowBlur` works), `<img>` / `<canvas>`, and plain `<text>` |
| Time zones | Only the device's local time zone and `'UTC'` are supported in `Intl` | Format other IANA time zones on your server |

---

## Troubleshooting

### Build, USB, and install issues

| Symptom | Fix |
| --- | --- |
| `needs a JDK, version 17 to 24` | Install JDK 17–24 (e.g. `scoop install temurin21-jdk`) or set `JAVA_HOME` |
| `the Android tools were not all installed` | Re-run `npx auwla android`; setup resumes where it left off |
| `No phone is connected` / `not allowed this PC yet` | Check the USB cable, enable USB debugging, unlock the phone, and accept the RSA prompt |
| `port 3001 is in use` | Stop the other server or pass `--port 3002` |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Uninstall the copy signed with a different key (debug vs. release), then reinstall |
| App is slow, freezes, or closes on Android | Run `npx auwla android --watch`, reproduce, and inspect `.auwla/app-report.txt` (includes startup breakdown, crash reason on Android 11+, and touch traces) |
| App closes unexpectedly on desktop | Inspect `.auwla/desktop-report.txt` (rewritten on each run) |
| Emulator crashes on launch | Restart the emulator and run `npx auwla android` (sets compatible emulator rendering) |

### Runtime issues

| Symptom | Fix |
| --- | --- |
| Blank screen on app launch | Avoid blocking the `/` route with `$routed`; load initial data inside `<Group>` (see [Routing & data](./routing-and-data.md#loading-data-on-the-first-screen-routed-vs-group)) |
| A list does not scroll | Give the container `overflow-y: auto` and a bounded height (`flex: 1; min-height: 0` or `height`) |
| Users get signed out after closing the app | Set `maxAge` on your session cookie (see [Cookies and persistent sign-in](./routing-and-data.md#cookies-and-persistent-sign-in)) |
| Network request fails silently | Re-run with `--log-network` to inspect every request in the logs |
| `Worker is not defined` (or another global) | Check [the few unavailable Web APIs](./web-apis-and-packages.md#the-few-web-apis-not-available-yet) and wrap browser-only code in a `.native.ts` file |
| An npm package renders unstyled | Import its `.css` file directly from your app code |

### Reading Android logs (`adb logcat`)

When debugging an Android runtime error directly, clear and read the filtered logcat output (PowerShell example):

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb logcat -c
# Reproduce the issue on your phone, then run:
& $adb logcat -d | Select-String -Pattern "Auwla|AndroidRuntime" | Select-Object -Last 60
```

Look for `Lynx reported an error` (non-fatal JS/view errors) or `FATAL EXCEPTION` (app crashes).

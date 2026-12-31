# Running & Publishing

The fastest way to build a universal Auwla app is **web first**: develop and iterate in the browser with `npx auwla dev`, check responsive layouts with touch simulation, and then run a single command to launch on desktop or Android.

---

## Desktop window (`npx auwla desktop`)

```bash
npx auwla desktop
```

Builds your app and opens it in a native desktop window (via `@lynx-js/lynxtron`, installed as a devDependency). If your app has an Auwla server, the command starts it locally on port `3001` (`--port` to change it, or `--server <url>` to point at a deployed server).

### Window title and native menu bar

Use standard [`<head>`](../head-management.md) in any component to control the desktop window's title and native menu bar (`<menu>` and `<menuitem>`):

```tsx
export function TasksPage() {
  let left = 3;
  let finished = 1;

  function addTask() { /* ... */ }
  function clearFinished() { /* ... */ }

  return (
    <main>
      <head>
        <title>"{left} left · Tasks"</title>
        <menu label="File">
          <menuitem label="New task" shortcut="CmdOrCtrl+N" onSelect={addTask} />
          <menuitem
            label="Clear finished"
            disabled={finished === 0}
            onSelect={clearFinished}
          />
        </menu>
      </head>
      ...
    </main>
  );
}
```

- Menus are reactive — labels and `disabled` state update live and unmount cleanly with the component.
- Menus with the same `label` merge automatically across components, and nested `<menu>` tags create submenus.
- `CmdOrCtrl` maps to `Ctrl` on Windows/Linux and `Cmd` on macOS.
- Browsers and phones ignore `<menu>`/`<menuitem>` inside `<head>`, so always provide in-page controls for the same actions.

Each desktop run writes diagnostics to `.auwla/desktop-report.txt` (routes, clicks, errors, and exit reason).

> **Current status:** `auwla desktop` is a development preview window; packaging standalone installable desktop binaries is not shipped yet.

---

## Running on an Android phone (`npx auwla android`)

### One-time prerequisites

- **JDK 17–24** installed (if you have multiple JDKs, Auwla picks a compatible one; on Windows, `scoop install temurin21-jdk` works well).
- **USB debugging** enabled in your phone's **Developer options**.
- **No Android Studio required:** on the first run, `auwla android` prompts to download Google's Android command-line tools automatically.

### Build, install, and launch

```bash
npx auwla android
```

Connect your phone over USB, accept the debugging prompt, and run `npx auwla android`. Auwla compiles your app, builds the Android APK, installs it, and opens it on your phone. If your app has a server, it starts locally on your PC and forwards over USB automatically.

### Live reload while developing (`--watch`)

```bash
npx auwla android --watch
```

Installs the app once, then pushes updated bundles to the phone every time you save a file:

- Keeps you on the current route with back history and `localStorage` preserved.
- Runs the same dev server as `auwla dev`, so you can view the browser and phone side-by-side.
- Automatically re-installs the APK only when native capabilities or `native.config.ts` change (such as using a new permission for the first time).
- Writes startup timings, crashes, and touch diagnostics to `.auwla/app-report.txt`.

> `--watch` builds unminified bundles for fast saves. Always benchmark real startup speed with `npx auwla android` (or `--release`).

---

## Android emulator (no Android Studio)

Once `auwla android` has installed the Android SDK tools, you can launch Google's emulator from the terminal (Windows PowerShell example):

```powershell
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "emulator"
& "$sdk\emulator\emulator.exe" -accel-check
```

If hardware acceleration (`WHPX`) is available, create and start a virtual device:

```powershell
$android = (Get-ChildItem "$sdk\cmdline-tools" -Recurse -Filter "android.*" | Where-Object { $_.Extension -in ".exe", ".bat", ".cmd" } | Select-Object -First 1).FullName
& $android emulator create
# If prompted for a missing system image:
& $android sdk install system-images/android-36/google_apis/x86_64

& $android emulator start medium_phone
```

Then run `npx auwla android` or `npx auwla android --watch` (unplug any physical phone first so ADB targets the emulator). Note that `--release` builds omit x86 emulator libraries and target real phones.

---

## Quick phone preview with Lynx Explorer (`npx auwla phone`)

Want a quick look on a phone without installing a JDK or Android tools?

1. Install [Lynx Explorer](https://lynxjs.org/guide/start/quick-start.html) on your phone.
2. Put your phone and PC on the same Wi-Fi network.
3. Run `npx auwla phone` and scan the QR code (pass `--ip <address>` if your PC has multiple network interfaces).

> Lynx Explorer is for quick visual previews only — device APIs (`share`, `unlock`, `files`, `geolocation`, `crypto`), safe-area edge insets, and custom native permissions require building your own app with `npx auwla android`.

---

## Publishing for Android (`npx auwla android --release`)

A release build points to your live HTTPS server and is cryptographically signed with your own release key.

### 1. Finalize `native.config.ts`

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  id: 'com.yourcompany.myapp',   // Permanent store ID — cannot change after publishing
  version: '1.0.0',              // Increment for every release
  icon: './icon.png',            // Square PNG >= 512x512 (keep corners safe for circular masks)
  server: 'https://api.yourapp.com', // Required for full-stack apps; must use https://
});
```

### 2. Build the signed release

```bash
npx auwla android --release
```

On the first release, Auwla offers to generate a signing keystore and prints the path to the key file and password file. **Back both up securely (e.g. in a password manager) and never commit them to Git** — Google Play requires the exact same key for every future update.

The build outputs two artifacts in `dist/`:

| Artifact | Use |
| --- | --- |
| `dist/<name>-release.apk` | Direct installation on any Android phone |
| `dist/<name>.aab` | Upload to Google Play Console |

- **Google Play 16 KB page-size compliance:** Supported automatically out of the box (emulator-only libraries are excluded from release builds).
- **Links that open the app:** With `links` in `native.config.ts`, the build also prints the file your website needs. See [Links that open your app](./links.md#step-3-tell-the-phones-that-the-app-is-yours).
- **Updating an existing app:** Bump `version` (and optionally `android.versionCode`) in `native.config.ts`, then run `npx auwla android --release` again.

### Building releases in CI (non-interactive)

Provide your signing credentials via environment variables so `--release` runs unattended (for example in GitHub Actions):

- `AUWLA_KEYSTORE` — path to your `.keystore` / `.jks` file
- `AUWLA_KEYSTORE_PASSWORD`
- `AUWLA_KEY_ALIAS`
- `AUWLA_KEY_PASSWORD`

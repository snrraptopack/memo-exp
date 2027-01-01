# Native apps (Experimental)

> **Build as one.** Everything you write for the web in Auwla — your `.auwla` components, HTML tags, CSS, reactivity, `@event` modifiers, `bind`, `<Transition>`, routing, `$fetch`, `$forms`, server functions, and live data — compiles directly into a native desktop, Android or iPhone app **with a single command**. The iPhone app is the newest: it runs in the simulator, and can't be published yet.

You do **not** rewrite your interface with `<View>` and `<Text>`, maintain a second mobile codebase, or learn a separate styling engine. There is no WebView either: `@auwla/universal` compiles your standard Auwla web app for [Lynx](https://lynxjs.org), rendering real native views and native text on the device while your web build stays untouched with **zero** native code in its bundle.

```text
                      your .auwla files
                             │
               ┌─────────────┴─────────────┐
           web build                  native build
      (npx auwla build)            (npx auwla android)
               │                           │
      <div>, <p>, <input>        native views, text, fields
               │                           │
           Browser               Desktop, Android, iPhone
```

---

## Start in one minute

### Option 1: Create a new universal app

```bash
npx auwla-create@latest --template universal            # client-only app
npx auwla-create@latest --template universal-fullstack  # with an Auwla server
```

This creates a standard Auwla project (see [Getting started](../getting-started.md)) pre-wired with `@auwla/universal` and `desktop`, `phone`, and `android` scripts.

### Option 2: Turn any existing Auwla web app into a native app

Install `@auwla/universal` alongside `@auwla/vite` and enable `universal: true` in `vite.config.ts`:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      universal: true,
    }),
  ],
});
```

That single flag is all it takes to make your existing web app build natively (`dist/native/app.bundle`). When you are ready to customize the app name, icon, store ID, or production server URL, add a [`native.config.ts`](./config-and-cli.md) beside `vite.config.ts`.

---

## One component, every platform

Write ordinary Auwla markup and CSS — no platform imports, no `if (isNative)` branches:

```tsx
export function QuickCounter() {
  let count = 0;
  const doubled = count * 2;

  return (
    <main class="page">
      <head>
        <title>"Count: {count}"</title>
      </head>

      <h1>"One codebase, every screen"</h1>
      <p class="summary">"{count} × 2 = {doubled}"</p>

      <div class="actions">
        <button class="primary" @click={count++}>"Add one"</button>
        <button class="ghost" disabled={count === 0} @click={count = 0}>"Reset"</button>
      </div>
    </main>
  );
}

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px;
  }

  .summary {
    font-size: 1.25rem;
    color: #52525b;
  }

  .actions {
    display: flex;
    gap: 12px;
  }

  .primary {
    padding: 12px 18px;
    border: 0;
    border-radius: 10px;
    background-color: #18181b;
    color: #ffffff;
  }

  .ghost {
    padding: 12px 18px;
    border: 1px solid #d4d4d8;
    border-radius: 10px;
    background: transparent;
  }
</style>
```

- **In the browser**, this renders real `<main>`, `<h1>`, `<p>`, and `<button>` elements and updates `document.title`.
- **On desktop, Android and iPhone**, the exact same component compiles to native views and native text, updates the desktop window title from `<head>`, and runs Auwla's compiled reactivity with no browser engine involved.

---

## One command per target

Every target runs from the same project folder. If your app has an Auwla server, `desktop`, `android`, `ios`, and `phone` automatically build and start your server for you:

| Where you want to run | Command | What happens |
| --- | --- | --- |
| Browser (fast dev loop) | `npx auwla dev` | Starts Vite dev server with hot updates |
| Desktop window | `npx auwla desktop` | Builds and opens the native app in a Lynxtron desktop window |
| Connected Android phone | `npx auwla android` | Builds the APK, installs it over USB, and launches it |
| Android with live reload | `npx auwla android --watch` | Installs once, then pushes changes to the phone on every save |
| iPhone simulator, on a Mac | `npx auwla ios` | Builds the iPhone app with Xcode and opens it in the simulator |
| Quick phone preview (no SDK) | `npx auwla phone` | Serves the bundle over Wi-Fi with a QR code for Lynx Explorer |
| Signed Android release | `npx auwla android --release` | Builds signed `<name>-release.apk` and `<name>.aab` for Google Play |

See [Running & publishing](./running-and-publishing.md) for the full setup and release workflow, and [Configuration, CLI & troubleshooting](./config-and-cli.md) for every CLI flag.

---

## How the three targets compare

| Capability | Browser | Desktop (`auwla desktop`) | Android (`auwla android`) |
| --- | --- | --- | --- |
| Same `.auwla` components, HTML & CSS | Yes | Yes | Yes |
| Real `window`, `document`, `navigator`, `fetch`, `WebSocket`, `localStorage` | Yes | Yes | Yes |
| Full-stack server functions, `$routed` & live data | Yes | Yes | Yes |
| Hardware back button & native page slides | Browser history | In-app links | Automatic |
| Desktop menu bar via `<head><menu>` | Ignored | Yes | Ignored |
| Device features (biometric lock, camera, share, haptics, GPS) | Standard web where supported | Clipboard, notifications, file picker | Full support |
| [A title bar of your own](./desktop.md#your-own-title-bar) | — | Yes | — |
| Publishable to end users | Yes (see [Deploying](../deploying.md)) | Yes, [an installer](./desktop.md#give-the-app-to-other-people) (tried on Windows, not signed) | Yes (APK & Play Store AAB) |

---

**On an iPhone**, `npx auwla ios` runs the same app in a simulator on a Mac. It can't be published to the App Store yet, and [a few things are missing](./running-and-publishing.md#what-an-iphone-app-doesnt-have-yet), so your web app is what iPhone users get today.

---

## What works — and the few things that differ

**Almost the entire web platform already works out of the box.** You do not need to memorize a restricted "native subset" of HTML, CSS, or DOM APIs — write your app the exact same way you write any Auwla web app, using the patterns from the core guides:

- **Auwla authoring & reactivity:** variables, derived values, `if`/`for`, [two-way `bind`](../bind.md), [`@event` modifiers](../event-modifiers.md) (`.prevent`, `.stop`, `.outside`, `.debounce`, `.cooldown`, `.flag`, `.if`, and custom modifiers), components, refs, and `$effect`/`$cleanup` all work identically.
- **Standard HTML, CSS, and Web APIs:** regular HTML elements, modern CSS (Flexbox, Grid, `:has()`, `@layer`, `@media`, `@container`, variables, gradients, `backdrop-filter: blur()`, fonts), `window`, `document`, `navigator`, `fetch`, `WebSocket`, `localStorage`, `document.cookie`, `Intl`, 2D `<canvas>`, `<svg>`, and DOM observers are all real on the native main thread — and larger capabilities are automatically bundled **only if your app uses them**.
- **Automatic permissions:** You never hand-edit Android manifests. When your app calls `navigator.geolocation` or `new Notification()`, the build detects it, adds the exact permission, and reports which file triggered it.
- **Instant reopen & offline resilience:** Native apps bundle all pages and assets locally so they open immediately offline, keep up to five recently visited pages alive for instant back navigation, and remember the last server data shown (`keepData: true`).
- **One server, many clients:** Because phone apps update through the app store while your server updates immediately, keep your [server functions](../server-functions.md) backward-compatible with older app versions.

Only a **small handful of web features** are not yet available on native (such as `Worker`, WebGL on the desktop, `indexedDB`, and App Store releases) — see [Current gaps](./config-and-cli.md#current-gaps) for the short list and workarounds.

---

## Native guides

Follow these pages for every native detail, API, and platform workflow:

| Guide | What you'll learn |
| --- | --- |
| [HTML, Styling, Forms, Media & Motion](./ui-and-styling.md) | HTML & modern CSS parity, forms & keyboards, `<dialog>` sheets, `@event` gestures & drag/swipe, scrolling & `onRefresh`, `<canvas>`/`<svg>`, safe areas, fonts, animations, and accessibility |
| [Routing, Data, Server & Storage](./routing-and-data.md) | Routes & kept-alive pages, connecting to local vs. production servers, `$routed` vs. `<Group>`, offline `keepData`, live WebSockets, cookies & sign-in, `localStorage`, and `Intl` |
| [Device & Native APIs](./device-apis.md) | Standard Web device APIs (`share`, `clipboard`, `geolocation`, `vibrate`, `Notification`, `permissions`, dark mode), `@auwla/universal/files`, `@auwla/universal/unlock`, `@auwla/universal/permissions`, auto-permissions, and `.native.ts` overrides |
| [News From Your Server](./push.md) | Push notifications that arrive while the app is closed, on phones and in browsers: keys, asking the person, saving the address, `sendPush`, and what to do when one doesn't arrive |
| [Links That Open Your App](./links.md) | A link to your website, tapped in a message, opens the same page in the app: `links`, the file your website needs, Google Play's key, and how to find out why a link still opens the browser |
| [Your Own Native Code](./plugins.md) | Plugins, for what Auwla has no API for: Java or Kotlin that your pages call like a function |
| [Web APIs, DOM & npm Packages](./web-apis-and-packages.md) | The few unavailable Web APIs, DOM measurement & `ResizeObserver` nuances, npm package usage, and mobile performance tips |
| [The Desktop App](./desktop.md) | The window's size, title and menus, a title bar that you draw yourself, and an installer for other people |
| [Running & Publishing](./running-and-publishing.md) | Web-first workflow, desktop windows & `<head>` menus, Android USB setup & `--watch` live reload, Android emulator, Lynx Explorer, and Play Store release signing |
| [Configuration, CLI & Troubleshooting](./config-and-cli.md) | Complete `native.config.ts` schema, every CLI command & flag, current limits with workarounds, and debugging with reports & `adb logcat` |

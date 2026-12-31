# Device & Native APIs

Auwla follows one rule for device capabilities: **where the web already has a standard API, use that API**.

You write `navigator.share()`, `navigator.clipboard`, `navigator.geolocation`, `navigator.vibrate()`, `new Notification()`, `navigator.onLine`, and `document.visibilityState` — the exact same code runs in the browser and on native devices. Only three capabilities that lack a clean web API (`@auwla/universal/files`, `@auwla/universal/unlock`, and `@auwla/universal/permissions`) have small `@auwla/universal/*` imports, and every one of them degrades gracefully in the browser too.

---

## Feature availability by platform

| Capability | API | Browser | Desktop | Android |
| --- | --- | --- | --- | --- |
| Copy & paste text | `navigator.clipboard` | Yes | Yes | Yes |
| Pick files / photos | `pickFiles()` (`@auwla/universal/files`) | Yes | Yes | Yes |
| Take a photo | `takePhoto()` (`@auwla/universal/files`) | Mobile / file picker | File picker | Camera |
| Download / save file | `<a href="…" download="…">` | Yes | Save dialog | Downloads |
| Local notifications | `new Notification()` | Yes | Yes | Yes |
| [News from your server](./push.md), also while the app is closed | `window.pushManager` | Safari | No | Yes |
| Geolocation | `navigator.geolocation` | Yes | No | Yes |
| [Geolocation while the screen is off](#while-the-screen-is-off) | `whileHidden` of `watchPosition()` | No | No | Yes |
| Share text / URLs | `navigator.share()` | Mobile browsers | No | Yes |
| Biometric / PIN unlock | `unlock()` (`@auwla/universal/unlock`) | No | No | Yes |
| Permissions status | `navigator.permissions.query()` | Yes | Yes | Yes |
| Open OS app settings | `openSettings()` (`@auwla/universal/permissions`) | No | No | Yes |
| Choose a contact | `navigator.contacts.select()` | Android browsers | No | Yes |
| Keep the screen on | `navigator.wakeLock` | Yes | No | Yes |
| Battery | `navigator.getBattery()` | Chromium | No | Yes |
| Haptic vibration | `navigator.vibrate()` | Some | No | Yes |
| External links (`https:`, `mailto:`, `tel:`) | `<a href="…">` | Yes | Yes | Yes |
| [Links that open the app](./links.md) | `links` in `native.config.ts` | — | No | Yes |
| Online / offline status | `navigator.onLine`, `online` / `offline` | Yes | Yes | Yes |
| Foreground / background | `document.visibilityState`, `visibilitychange` | Yes | Yes | Yes |
| Dark mode | `@media (prefers-color-scheme: dark)` | Yes | Yes | Yes |

---

## Feature detection & automatic permissions

### Always feature-detect, never sniff `userAgent`

On targets where a capability is unavailable, the property is omitted from `navigator` (or the module helper returns `false`):

```tsx
export function ShareButton({ url }: { url: string }) {
  let canShare = false;

  // Check in $effect so SSR on the server never accesses `navigator`
  $effect(() => {
    canShare = 'share' in navigator;
  });

  return (
    <div>
      if (canShare) {
        <button @click={void navigator.share({ title: 'Check this out', url })}>
          "Share"
        </button>
      }
    </div>
  );
}
```

### Zero-config permissions & dead-code stripping

You never maintain an Android permission list by hand. During the native build, Auwla inspects your compiled bundle and includes **only** the native APIs and Android permissions your app actually references, then prints a clear report:

```text
Native APIs the app uses: navigator.clipboard, navigator.geolocation

Permissions the app has for them:
  ACCESS_COARSE_LOCATION  navigator.geolocation, in src/pages/Map.auwla
```

- **Write the API directly on `navigator`:** `navigator.share(...)` and `const { share } = navigator` are detected automatically; aliasing `const nav = navigator; nav.share(...)` is not.
- **Fine vs. coarse location:** `navigator.geolocation` only requests `ACCESS_FINE_LOCATION` if your code passes `enableHighAccuracy: true`; otherwise it asks only for coarse location. A person who allowed the coarse one earlier is asked once more when your code first wants the fine one. If they keep the coarse one, you get that.
- **One question at a time:** when two parts of your app ask at once, the phone shows one question after the other, and the same question only once.
- **Runtime prompts:** Only `navigator.geolocation`, `Notification` and `pushManager.subscribe()` prompt the user on Android, automatically on first use. Trigger them from a user action (like a button click), never on app startup.
- **Explain why (`reasons`):** Provide user-facing rationale strings in `native.config.ts` (`reasons: { location: '...', notification: '...' }`), shown before re-prompting users who previously declined.
- **Exclude unwanted library APIs (`leaveOut`):** If a third-party package references an API you don't want, exclude it in `native.config.ts`: `leaveOut: ['vibrate']`.

---

## Standard Web device APIs

### Share, clipboard, and haptics

```tsx
// Share sheet on Android & mobile browsers (files not yet supported natively)
await navigator.share({ title: 'Banter', text: 'Join my room', url });

// Clipboard (call inside a user click/tap handler)
await navigator.clipboard.writeText(inviteLink);
const pasted = await navigator.clipboard.readText();

// Haptic buzz (10–20ms = light tap, array = pulse pattern)
navigator.vibrate?.(12);
navigator.vibrate?.([100, 50, 100]);
```

> Never use vibration as the sole feedback for an action — Android users can disable touch haptics in system settings without notifying the app.

### Notifications

```tsx
import { navigate } from '@auwla/router';

async function notifyMessage(sender: string, body: string, roomCode: string) {
  if (typeof Notification === 'undefined') return;
  if (await Notification.requestPermission() !== 'granted') return;

  const page = `/r/${roomCode}` as const;
  const note = new Notification(sender, { body, tag: `room-${roomCode}`, navigate: page });
  // For browsers that don't know `navigate` yet. The app doesn't open the page twice.
  note.onclick = () => navigate(page);
}
```

- **`navigate`** is the page a press opens, **also when the app was closed since**. Back then leads to your first page.
- Reusing `tag` replaces the previous notification for that thread instead of stacking duplicates. It does so quietly. Add `renotify: true` to make a sound again.
- Your app must be running to show one of these. For news that must arrive while the app is closed, your server sends it: [News from your server](./push.md).

### Geolocation

```tsx
let coords: [number, number] | null = null;
let errorText = '';

function findMe() {
  navigator.geolocation.getCurrentPosition(
    ({ coords: c }) => {
      coords = [c.latitude, c.longitude];
      errorText = '';
    },
    (err) => {
      errorText = err.message;
    },
    { enableHighAccuracy: true, timeout: 20_000 },
  );
}
```

- The phone asks the person the first time. They can say no, or allow only a rough place, so always give the second function.
- `watchPosition()` calls you with each new place, up to once a second, until you call `clearWatch()`. It works while your app is on the screen.
- When the person turns off Location for the whole phone, the second function hears of it with `error.code === error.POSITION_UNAVAILABLE`. A watch isn't over then: places come again once they turn it back on.

#### While the screen is off

Someone who shares their way home puts the phone in a pocket. The screen turns off, or another app comes in front, and an ordinary watch stops. Add `whileHidden` to go on:

```tsx
// src/Trip.auwla
import { savePlace } from '#server-functions/trip';

/** Ama does not need to know it more often, and each time costs battery and data. */
const EVERY = 15_000;

export function Trip() {
  let watch: number | null = null;
  let lastSent = 0;
  let problem = '';

  function start() {
    problem = '';
    watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        problem = '';
        if (Date.now() - lastSent < EVERY) return;
        lastSent = Date.now();
        savePlace(coords.latitude, coords.longitude).catch(() => {
          // No network just now. The next place tries again.
          lastSent = 0;
        });
      },
      (error) => {
        problem = error.code === error.PERMISSION_DENIED
          ? 'You said no to sharing your location. You can allow it in your phone\'s settings.'
          : 'Your phone can\'t tell where you are. Is Location turned on?';
      },
      { enableHighAccuracy: true, whileHidden: 'Ama can see where you are.' },
    );
  }

  function stop() {
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = null;
  }

  return (
    <section>
      if (watch === null) {
        <button type="button" @click=start>"Share my way home"</button>
      } else {
        <button type="button" @click=stop>"I'm home, stop sharing"</button>
      }
      if (problem !== '') {
        <p role="alert">problem</p>
      }
    </section>
  );
}
```

`savePlace` is a [server function](../server-functions.md) of the app. Your code goes on running as it did on the screen: it can call your server, and change what the page shows when the person comes back.

**The text is for the person who holds the phone.** Android shows it in a notification as long as the watch goes on, and pressing it opens your app. Say who sees their place, not that "a service is running". The first time, the phone asks for notifications as well. If the person says no to those, the watch still goes on.

**You allow it once, in `native.config.ts`.** The build stops until you do, because a package you installed could use it without you knowing:

```text
auwla: watchPosition with whileHidden, in src/Trip.auwla, needs FOREGROUND_SERVICE_LOCATION, and a store wants to know why.
Fix: If your app should have it, add this to native.config.ts: android: { permissions: ['FOREGROUND_SERVICE_LOCATION'] }
If not, leave it out: leaveOut: ['location-hidden']
```

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  android: {
    permissions: ['FOREGROUND_SERVICE_LOCATION'],
  },
});
```

Good to know:

| | |
| --- | --- |
| When may it start? | While your app is on the screen, such as when a button is pressed. Android refuses it later, and your app logs a warning |
| When does it end? | When you call `clearWatch()`, or when the person closes the app by swiping it away. It does not start again by itself |
| What does it cost? | Battery. The phone looks for its place all the time, so stop it as soon as you can |
| In a browser? | Browsers ignore `whileHidden`, and stop once the page is hidden |
| Google Play? | When you upload the app, Play asks what it does with this, and for a [short video of it](https://support.google.com/googleplay/android-developer/answer/13392821) |

### Contacts

```tsx
async function choose() {
  const [friend] = await navigator.contacts.select(['name', 'tel']);
  if (friend !== undefined) {
    number = friend.tel?.[0] ?? '';
  }
}
```

It opens the phone's own list, and your app gets only the one the person taps. So it needs **no permission**. You get an empty list when they go back. `getProperties()` gives what you can ask for: `name`, `tel` and `email`. Android gives a number or an email address, not both at once.

### Screen and battery

```tsx
$effect(() => {
  let lock: WakeLockSentinel | undefined;

  async function keepOn() {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      lock = await navigator.wakeLock.request('screen');
    }
  }

  void keepOn();
  // A lock ends when the person leaves the app, so ask again when they are back.
  document.addEventListener('visibilitychange', keepOn);
  return () => {
    document.removeEventListener('visibilitychange', keepOn);
    void lock?.release();
  };
});
```

```tsx
const battery = await navigator.getBattery();
const isLow = battery.level < 0.15 && !battery.charging;
battery.addEventListener('levelchange', () => { level = battery.level; });
```

Neither needs a permission.

### Connectivity, app lifecycle, links, and dark mode

- **Offline detection:** Read `navigator.onLine` and listen to `window` `'online'` / `'offline'` events inside `$effect` (returning a cleanup callback — see [Effects](../effects.md#cleaning-up)).
- **Foreground / background:** Listen to `document` `'visibilitychange'` and read `document.visibilityState` (`'visible'` or `'hidden'`) to save drafts or lock sensitive screens.
- **External links & downloads:** `<a href="https://...">`, `mailto:`, and `tel:` open the OS browser, mail client, or dialer without leaving your app's state. `<a href="..." download="invoice.pdf">` saves to Downloads on Android or opens a Save dialog on desktop (works for server URLs, Blob URLs, and `canvas.toDataURL()`).
- **Dark mode:** Use standard `@media (prefers-color-scheme: dark)` and `window.matchMedia('(prefers-color-scheme: dark)')`, and set `background: { light: '#ffffff', dark: '#18181b' }` in `native.config.ts` to prevent launch flashes. Desktop windows read the PC's setting when they open, when the person returns to them, and once a minute. For user-toggled themes, toggle `document.documentElement.dataset.theme` and match `:root[data-theme='dark']` in CSS.

---

## `@auwla/universal/*` device modules

### Photos and files (`@auwla/universal/files`)

```ts
import { pickFiles, takePhoto } from '@auwla/universal/files';
```

| Function | Signature | Returns |
| --- | --- | --- |
| `pickFiles` | `pickFiles(options?: { accept?: string; multiple?: boolean; maxSize?: number })` | `Promise<File[]>` (`[]` if cancelled) |
| `takePhoto` | `takePhoto(options?: { maxSize?: number })` | `Promise<File \| null>` (`null` if cancelled) |

```tsx
import { pickFiles, takePhoto } from '@auwla/universal/files';
import { uploadPhoto } from '#server-functions/media';

export function PhotoPicker() {
  let preview = '';

  async function chooseFromLibrary() {
    const [file] = await pickFiles({ accept: 'image/*', maxSize: 1600 });
    if (!file) return;
    preview = URL.createObjectURL(file);
    await uploadPhoto(file);
  }

  async function snapPhoto() {
    const file = await takePhoto({ maxSize: 1600 });
    if (!file) return;
    preview = URL.createObjectURL(file);
    await uploadPhoto(file);
  }

  return (
    <section>
      <button @click.cooldown(500).flag("busy")=chooseFromLibrary>"Pick photo"</button>
      <button @click.cooldown(500).flag("busy")=snapPhoto>"Take photo"</button>
      if (preview !== '') {
        <img class="preview" src=preview alt="Selected photo" />
      }
    </section>
  );
}
```

- Always call from a click/tap handler.
- Returns standard web `File` objects ready for server functions and `URL.createObjectURL()`.
- **`maxSize`** scales large photos so their longest edge fits within `maxSize` pixels before upload (reducing 5+ MB phone photos to a few hundred KB). On desktop, images stay at original resolution.
- Files up to **50 MB** are supported and need **no** storage permissions because the user explicitly selects them.

### Biometric & PIN unlock (`@auwla/universal/unlock`)

```ts
import { canUnlock, unlock, hideWhenAway } from '@auwla/universal/unlock';
```

| Function | Signature | Behavior |
| --- | --- | --- |
| `canUnlock` | `canUnlock(): Promise<boolean>` | `true` on Android when fingerprint, face, or device PIN is enrolled; `false` on web/desktop |
| `unlock` | `unlock(options: { reason: string }): Promise<boolean>` | Prompts the OS biometric/PIN sheet; returns `true` on match, `false` if cancelled/failed |
| `hideWhenAway` | `hideWhenAway(hide: boolean): void` | Blanks the app thumbnail in Android's recent-apps switcher (and blocks screenshots on Android < 13) |

```tsx
import { canUnlock, unlock, hideWhenAway } from '@auwla/universal/unlock';

export function VaultGate({ children }: { children: unknown }) {
  let locked = false;
  let prompting = false;

  async function requestUnlock() {
    if (!(await canUnlock())) {
      locked = false;
      return;
    }
    prompting = true;
    try {
      if (await unlock({ reason: 'Unlock your journal' })) {
        locked = false;
      }
    } finally {
      prompting = false;
    }
  }

  $effect(() => {
    hideWhenAway(true);
    const onVisibility = () => {
      if (prompting) return; // Biometric prompt can momentarily hide the window
      if (document.visibilityState === 'hidden') locked = true;
      else if (locked) void requestUnlock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      hideWhenAway(false);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  return (
    <div>
      if (locked) {
        <button @click=requestUnlock>"Unlock"</button>
      } else {
        children
      }
    </div>
  );
}
```

> `unlock()` guards the UI screen; it does not encrypt data stored in `localStorage`.

### Permissions & opening OS settings (`@auwla/universal/permissions`)

```ts
import { canOpenSettings, openSettings } from '@auwla/universal/permissions';
```

Check permission state without prompting using `navigator.permissions.query({ name })` (supports `'geolocation'`, `'notifications'`, `'clipboard-read'`, `'clipboard-write'`, `'persistent-storage'`). After a user declines twice on Android, `state` becomes `'denied'` and only the system Settings screen can re-enable it:

```tsx
import { canOpenSettings, openSettings } from '@auwla/universal/permissions';

export function LocationBlocked() {
  return (
    <section>
      <p>"Location access is turned off for this app."</p>
      if (canOpenSettings()) {
        <button @click={void openSettings()}>"Open app settings"</button>
      }
    </section>
  );
}
```

`PermissionStatus.onchange` automatically updates when the user returns from system settings.

---

## Something that is not here

Write it yourself, in a folder of your app: [Your own native code (plugins)](./plugins.md) starts from nothing and needs no Android experience.

---

## Platform-specific files (`.native.*`)

When a small module genuinely needs different behavior on web vs. native (such as a browser PWA install banner or browser-only API), place a `.native` sibling beside the web file:

```text
src/
  install-banner.ts          ← used by the web build
  install-banner.native.ts   ← used by desktop & Android builds
```

Import it using its normal path (`import { showInstallPrompt } from './install-banner';`). Both files must export the same names (TypeScript type-checks against the non-`.native` file).

- Works for `.ts`, `.auwla`, `.css`, and image assets.
- Does not apply inside the `server/` directory, which only runs on your server.

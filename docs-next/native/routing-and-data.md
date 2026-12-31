# Routing, Data, Server & Storage

Your full-stack Auwla app — routes, links, `$routed` loaders, `$fetch`, `$forms`, server functions, cookies, live queries, WebSockets, `localStorage`, and `Intl` — runs on desktop and Android with the same code you write for the web.

For core concepts, see [Routing](../routing.md), [Data](../data.md), [Server](../server.md), [Server functions](../server-functions.md), [Cookies and sign-in](../server-auth.md), [Live data](../server-live.md), and [Dates, numbers and languages](../dates-and-languages.md). This page explains the native-specific behaviors to know.

---

## Routing, links, and kept-alive pages

Use standard Auwla routing (`route`, `route-to`, `navigate()`, `params`, and `route.pending`) exactly as in [Routing](../routing.md):

```tsx
export function RoomLink({ room }: { room: { code: string; name: string } }) {
  return (
    <a class="room" route-to={{ path: '/r/:code', params: { code: room.code } }}>
      room.name
    </a>
  );
}
```

Native apps open at `/` and add native navigation ergonomics automatically:

- **Back navigation:** Android's hardware/gesture back button navigates back through the route stack and exits the app from the root screen. A link pointing to the screen you just came from (like a top-bar `‹ Back` link) pops back instead of pushing a duplicate. On desktop there is no browser back button, so include in-app navigation links.
- **Active & loading states:** `aria-current="page"`, `aria-busy="true"`, `html[data-navigating]`, and `route.pending` work identically to the web.
- **Kept-alive page stack (up to 5 pages):** When you follow a link to another screen on native, the previous screen stays alive in memory (preserving scroll position and form inputs) so going back is instantaneous. Tab screens linked from a `<nav>` stay alive too.
  - **`$effect` pauses while hidden:** When a page moves behind another screen, its `$effect` cleanup runs (so timers, listeners, or watchers don't waste battery in the background), and the effect re-runs when the user returns.
  - **`$cleanup` runs once at final teardown:** Runs when the page is popped by going back, evicted past the 5-page cap, or cleared on sign-in/sign-out.
  - Put one-time initialization in the component body, not in an `$effect`, if it should not repeat when returning from a child screen.
  - Set `keepData: false` in `native.config.ts` to also disable kept-alive pages.

---

## Connecting to your server

In a browser, relative requests like `/api/notes` and `#server-functions/...` automatically go to the page's origin. Because a native app is bundled on the device, Auwla routes those requests to the right server based on how you run it:

| Command | Server the native app calls |
| --- | --- |
| `npx auwla desktop`, `phone`, `android` | The local server started on your PC (port `3001` by default, or `--port`) |
| `npx auwla android --release` | `server` in `native.config.ts` (must be `https://...`) |
| Any command with `--server <url>` | That exact URL (does not start a local server) |

You can set your production server URL in `native.config.ts` early — local commands ignore it until `--release`, unless you explicitly specify both `development` and `release`:

```ts
// native.config.ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Huddle',
  id: 'com.example.huddle',
  server: {
    development: 'https://staging.example.com', // optional; omit to use your PC's server
    release: 'https://huddle.example.com',
  },
});
```

> **Calling third-party APIs:** `fetch('https://api.example.com/...')` works with or without your own Auwla server. Native apps are not restricted by browser CORS, but your web version still is — test third-party fetches in a browser too.

---

## Loading data on the first screen (`$routed` vs. `<Group>`)

[`$routed`](../routing.md) works on native just as on the web: while the next route's data loads, the current screen stays visible.

**Watch out on the initial route (`/`):** when the app first launches, there is no previous screen to hold. If the root route blocks on `$routed`, users see a blank screen until the network responds (or indefinitely if they launch offline).

Prefer loading the initial screen's data with a server function or `$fetch` inside a `<Group>` so users immediately see your app chrome, loading state, and an offline retry button — and reserve `$routed` on `/` for fast gatekeepers like auth redirects:

```tsx
import { Group, type ErrorPolicyComponentProps } from '@auwla/data';
import { listMessages } from '#server-functions/chat';

function Failed({ retry }: ErrorPolicyComponentProps) {
  return (
    <div>
      <p>"Could not reach the server."</p>
      <button @click=retry>"Try again"</button>
    </div>
  );
}

export function HomePage() {
  const messages = listMessages();

  return (
    <main class="page">
      <header><h1>"Inbox"</h1></header>

      <Group pending={() => <p class="muted">"Loading messages…"</p>} error=Failed>
        <section suspend>
          for (const msg of messages) {
            <article key={msg.id}>msg.text</article>
          }
        </section>
      </Group>
    </main>
  );
}
```

---

## Instant startup & offline data (`keepData`)

By default (`keepData: true`), native apps automatically cache the last read data from server functions and `$fetch` on the device:

- Reopening the app or revisiting a screen displays the last known data **immediately** (even offline) while refreshing from your server in the background.
- Requests with custom headers (like manual `Authorization` headers) are skipped automatically.
- Whenever your server sets or clears a cookie (sign-in / sign-out), Auwla automatically wipes the cached data.
- **When to turn it off:** Set `keepData: false` in `native.config.ts` if your app displays sensitive or strictly real-time data (like account balances) that should never appear stale for a moment, or if you authenticate users without cookies.

You don't need a store of your own for this. Keep only what never came from your server in [`localStorage`](./web-apis-and-packages.md), such as a message that is still to be sent.

### When you update your app

The data stays on the phone when someone installs a new version of your app. The new version opens with what the old one saved, even offline, and asks your server for fresh data as soon as it can.

Sometimes a new version needs its data in another **shape**. Say version 1.0 of your app got a profile like this from your server:

```json
{ "name": "Ama Mensah" }
```

In version 1.1 you changed the server function, and your page now reads `profile.names[0]`:

```json
{ "names": ["Ama", "Mensah"] }
```

The phone still has the old answer, which has no `names`. Tell Auwla that the data has changed, by giving it a version in `native.config.ts`:

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  // 1 is what you have without this line. Raise it by one each time the shape changes.
  keepData: { version: 2 },
});
```

The new app then starts without the old data, and loads it from your server the first time, with your usual loading signs.

**What needs a higher version:** a field that your pages read was renamed or removed, or holds something of another kind, such as a list where there was a text. A new field that your page reads needs one too, as the old answer doesn't have it. **What needs none:** changes to your pages, your styles, or a server function that still gives the same fields.

If you forget it and a page fails because of an old answer, Auwla throws the old data away and asks your server again. So nobody stays on a broken page while they are online. Offline they see your loading or error view, as on the first day. Auwla can only see a page that **fails**, though: one that shows an empty name goes unnoticed until the fresh data arrives. That is why the version is worth raising.

---

## Live data, WebSockets, and sign-in cookies

### Live queries & WebSocket rooms

[Live server functions](../server-live.md) and [WebSocket rooms](../server-streaming.md) run over native WebSockets and **automatically reconnect** whenever connectivity returns (`online`) or the user brings the app back to the foreground (`visibilitychange`).

As on the web, do not call `$track(room)` synchronously inside the `$effect` that opens the connection (that would re-run the effect every time connection state changes). Check status inside your handler or timer callback instead:

```tsx
$effect(() => {
  const room = joinPresence();

  const timer = setInterval(() => {
    if ($track(room).status === 'open') {
      void room.send('ping');
    }
  }, 30_000);

  return () => {
    clearInterval(timer);
    room.close();
  };
});
```

### Cookies and persistent sign-in

Server-set cookies (including `HttpOnly` session cookies) work automatically across all requests, images/media (`/media/...`), and WebSockets.

**Always give session cookies a `maxAge` or `expires`:** phones terminate background apps frequently, and session-only cookies without a lifetime are cleared when the app closes:

```ts
// server/functions/auth.ts
setCookie(response, 'session', sessionId, {
  httpOnly: true,
  sameSite: 'lax',
  maxAge: 60 * 60 * 24 * 30, // 30 days
});
```

- Requests to your own server include cookies automatically; for another host, pass `fetch(url, { credentials: 'include' })`.
- `document.cookie` works for non-`HttpOnly` cookies (for example sending a timezone cookie to your server).

---

## Device storage, dates, numbers, and IDs

### `localStorage`

`localStorage` is persisted to a private file on the device and works identically across web, desktop, and Android. In full-stack apps (which also render on the server during SSR), read and write `localStorage` inside `$effect` or event handlers:

```tsx
export function DraftBox() {
  let draft = '';

  $effect(() => {
    draft = localStorage.getItem('draft') ?? '';
  });

  $effect(() => {
    localStorage.setItem('draft', draft);
  });

  return <textarea bind=draft placeholder="Saved automatically…" />;
}
```

Use `localStorage` for small preferences, drafts, and local state — never for passwords, secrets, or large binary files. (`sessionStorage` and `indexedDB` are not available on native.)

### Dates, numbers, locales, and `crypto`

Standard `toLocaleString()`, `toLocaleDateString()`, `toLocaleTimeString()`, `Intl.DateTimeFormat`, `Intl.NumberFormat`, `Intl.RelativeTimeFormat`, `Intl.PluralRules`, `Intl.Segmenter`, `crypto.randomUUID()`, and `crypto.getRandomValues()` work natively with zero imports:

```tsx
<time>sentAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })</time>
<p>total.toLocaleString('en-GH', { style: 'currency', currency: 'GHS' })</p>
```

- **Locale bundling:** Pass `undefined` to format in the user's device language (including Android's 24-hour clock setting). Any locale string written literally in your code (like `'en-GH'`) is detected and bundled automatically. If you select locales dynamically, list the allowed codes in a static constant (`const LOCALES = ['fr-FR', 'de-DE']`) so the build includes them.
- **Pay-for-what-you-use:** Apps that don't use `Intl` bundle zero locale data. Using date/number formatting adds ~45 kB plus ~5 kB per explicit locale.
- **Limits:** Only the device's local time zone and `'UTC'` are supported (for arbitrary IANA time zones, format on the server). Call `crypto.randomUUID()` inside a component or handler rather than at module top level so device entropy is ready. `crypto.subtle` is not available yet.

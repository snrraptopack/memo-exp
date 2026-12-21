# The device

Signing in, being offline, dark mode, and the app going to the background. All of it is the web's own:
code written for the browser works in the native app as it is.

| I want to | Write | Desktop | Android |
| --- | --- | --- | --- |
| keep people signed in | nothing: cookies work | yes | yes |
| know if there is a network | `navigator.onLine`, `online`, `offline` | yes | yes |
| know if the app is in front | `document.visibilityState`, `visibilitychange` | yes | yes |
| know the window's size | `@media (min-width: …)`, `matchMedia()`, `innerWidth`, `resize` | yes | yes |
| follow the dark look | `@media (prefers-color-scheme: dark)`, `matchMedia()` | stays light | yes |
| know the person's language | `navigator.language` | yes | yes |

## Signing in

Your server sets a cookie, and the app sends it back with every request and live connection, as a
browser does. You change nothing.

**Give the cookie a lifetime.** Without one it is forgotten when the app closes, and phones close apps
often, so people would have to sign in again and again:

```ts
setCookie(response, 'session', id, { maxAge: 60 * 60 * 24 * 30 }); // 30 days
```

- Requests to your app's own server carry cookies by themselves. For another server, ask for it:
  `fetch(url, { credentials: 'include' })`.
- `document.cookie` does not exist in a native app. For a value the page itself reads, use `storage`.

## Being offline

```auwla
export function OfflineNote() {
  let offline = false;

  $effect(() => {
    const read = () => {
      offline = !navigator.onLine;
    };
    read();
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    return () => {
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
    };
  });

  return (
    <View>
      if (offline) {
        <Text>"You're offline"</Text>
      }
    </View>
  );
}
```

`onLine` says whether the device has a network, not whether your server can be reached.

**Live data needs none of this.** It reconnects by itself, at once, when the network comes back or the
person returns to the app.

## Leaving the app and coming back

```ts
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveDraft();
});
```

On a phone the app is hidden when the person goes to another app or turns the screen off. On the desktop
it is hidden when the window is minimized.

## Dark mode

Write the dark look in your styles, as on the web:

```css
.card {
  color: #18181b;
  background-color: #ffffff;
}

@media (prefers-color-scheme: dark) {
  .card {
    color: #fafafa;
    background-color: #27272a;
  }
}
```

It changes at once when the person changes their phone's setting. Then give the app both backgrounds in
`native.config.ts`, or it opens with a white flash in the dark:

```ts
background: { light: '#ffffff', dark: '#18181b' },
```

In code, `matchMedia('(prefers-color-scheme: dark)').matches` gives the same answer.

## The size of the window

It changes when a phone is turned, or a desktop window is dragged wider. Use `@media` where styles are
enough. Where the page itself must differ, ask in code:

```ts
const wide = window.matchMedia('(min-width: 600px)');
wide.addEventListener('change', () => {
  showSidebar = wide.matches;
});
```

- A native `matchMedia` knows `min-width`, `max-width`, `min-height`, `max-height`, `orientation` and
  `prefers-color-scheme`, joined with `and`. For any other question, `matches` is false.
- `window.innerWidth` and `window.innerHeight` are 0 until the page is first on the screen. Read them in
  an event, or use `matchMedia`, which tells you when its answer changes.

## Only these parts of `window` and `document`

A native app has no web page inside, so `window` and `document` do not exist there. The build makes
these work anyway, written just like this:

- `window.addEventListener`, `window.removeEventListener`, `window.matchMedia`, `window.navigator`,
  `window.innerWidth`, `window.innerHeight`
- `document.addEventListener`, `document.removeEventListener`, `document.visibilityState`,
  `document.hidden`

Don't check for them with `typeof window !== 'undefined'`: that is false in a native app, so the code
after it is skipped. Put browser-only code in an effect instead, which never runs on the server.

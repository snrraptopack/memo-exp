# The web's APIs

`window`, `document` and `navigator` are real in a native app. Write the same code as in a browser:

```ts
window.addEventListener('resize', measure);
document.title = '3 new messages';
if ('share' in navigator) navigator.share({ url });
```

There is nothing to import and no other name to learn. A package from npm finds them too.

| Page | What is on it |
| --- | --- |
| [`window`](./window.md) | its size, its events, `matchMedia`, scrolling, `getComputedStyle`, `location` |
| [`document`](./document.md) | finding and making elements, the title, cookies, a theme on `<html>`, clicks outside |
| [`navigator`](./navigator.md) | the network, languages, sharing, copying, where the phone is, buzzing |
| [Elements](./elements.md) | reading, changing, measuring and moving one; its events |
| [Observers](./observers.md) | told when an element is seen, resized or changed |
| [Packages from npm](./packages.md) | which ones work, and what to look for |

## Is it there?

Find a name here. **Yes** means that it works as in a browser, or that the page says what differs.

### Asking a server

| Name | In a native app |
| --- | --- |
| `fetch`, `Request`, `Response`, `Headers`, `FormData`, `AbortController`, streams | yes |
| `WebSocket` | yes |
| `EventSource`, `XMLHttpRequest` | no; use `fetch`, or [live data](../writing/data-and-server.md) |

An address such as `/api/notes` goes to [your app's server](../writing/data-and-server.md).

### Saving on the device

| Name | In a native app |
| --- | --- |
| `localStorage` | [yes](../writing/storage.md) |
| `document.cookie` | [yes](./document.md#cookies) |
| `sessionStorage`, `indexedDB`, `caches` | no; use `localStorage` |

### Working things out

| Name | In a native app |
| --- | --- |
| `URL`, `URLSearchParams`, `Blob`, `File` | yes |
| `structuredClone`, `TextEncoder`, `TextDecoder`, `atob`, `btoa`, `queueMicrotask` | yes |
| `setTimeout`, `setInterval`, `requestAnimationFrame`, `performance.now()` | yes |
| `requestIdleCallback` | no; use `setTimeout` |
| `Intl`, `toLocaleString()` | [most of it](../writing/dates-and-numbers.md) |
| `crypto.randomUUID()`, `crypto.getRandomValues()` | yes; `crypto.subtle` no |
| `Worker`, `BroadcastChannel` | no |
| `import('./later')` | yes, with the path written out. The module is in the app already, and runs when it is first asked for |

### Drawing, pictures and sound

| Name | In a native app |
| --- | --- |
| `<canvas>`, `Path2D`, `new Image()`, `createImageBitmap()`, `document.fonts` | [yes](../writing/html.md#draw-on-a-canvas); WebGL on Android |
| `<svg>` | [yes](../writing/pictures.md#icons-and-drawings) |
| `element.animate()` | [yes](../writing/motion.md#from-code) |
| `document.startViewTransition()` | no; [pages move by themselves](../writing/motion.md) |
| `<audio>`, `<video>` | [on Android](../writing/video-and-web-pages.md) |
| `MediaRecorder`, `getUserMedia`, `AudioContext`, `RTCPeerConnection` | no |

### Asking the person

| Name | In a native app |
| --- | --- |
| `confirm()`, `alert()`, `<dialog>` | [yes](../writing/dialogs.md) |
| `prompt()` | no; use a `<dialog>` with a field |
| `Notification` | [yes](../features/notifications.md) |
| `window.pushManager` | [on Android](../features/notifications.md#from-your-server-while-the-app-is-closed) |
| `<a download>` | [yes](../writing/html.md#let-a-person-keep-a-file) |
| `window.open()`, `window.print()` | no; use [a link](../features/links-out.md) |
| `window.minimize()`, `maximize()`, `restore()`, `close()` | on the desktop, for [a title bar of your own](../running/desktop.md#the-windows-size-and-a-title-bar-of-your-own) |

What is not on this page or the ones above is not there. To be sure, ask as in a browser: `typeof Worker === 'undefined'`.

## In an app with a server

`window` and `document` exist in the browser and in the native app, and not on the server that renders your page. So use them in an
`$effect` or in a handler, which only run where there is a page:

```ts
// Not like this: the server runs this line too, and has no window.
const wide = window.innerWidth > 600;
```

```ts
// Like this.
let wide = false;
$effect(() => {
  wide = window.innerWidth > 600;
});
```

`typeof window !== 'undefined'` is true in a browser **and** in the native app. It tells you that this is no server, and not which of
the two it is. For code that only one of them should have, use a [`.native.ts` file](../writing/native-files.md).

## Your app gets only what it uses

You list none of this. The build looks at your finished code, your packages' included, and puts in the larger parts, such as the canvas or
`navigator.share`, only where something names them.

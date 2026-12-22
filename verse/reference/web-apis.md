# Which parts of the web work

Your code runs in a native app without a web page around it. This is what is there.

| | In a native app |
| --- | --- |
| `fetch`, `Request`, `Response`, `Headers`, `AbortController`, streams | yes |
| `WebSocket` | yes |
| `URL`, `URLSearchParams`, `Blob`, `File`, `FormData` | yes, `new FormData(form)` too |
| `structuredClone`, `TextEncoder`, `atob`, timers, `requestAnimationFrame` | yes |
| `Intl`, `toLocaleString` | [most of it](../writing/dates-and-numbers.md) |
| `crypto.randomUUID`, `crypto.getRandomValues` | yes; `crypto.subtle` no |
| `navigator.onLine`, `navigator.language`, and [the features](../features/README.md) | yes |
| `localStorage` | use [`storage`](../writing/storage.md) |
| `document.cookie` | no; [cookies themselves work](../features/sign-in.md) |
| `document.querySelector`, `getBoundingClientRect` | no; use a [`ref`](../writing/components.md#reach-an-element) |
| `ResizeObserver`, `performance.now()` | yes |
| `IntersectionObserver`, `MutationObserver` | no |
| `indexedDB`, `Worker`, `EventSource`, `XMLHttpRequest`, `BroadcastChannel` | no |
| `import()` | no |
| `<svg>` | [yes](../writing/components.md#icons-and-drawings) |
| HTML tags, forms among them | [most of them](../writing/html.md) |
| `<iframe>`, `<dialog>`, `<audio>`, `<table>` | no; there are [`WebView` and `Dialog`](./components.md) |
| `innerHTML` | only for one `<svg>` |
| `window.confirm`, `alert`, `prompt` | no; use [`Dialog`](../writing/dialogs.md) |

## `window` and `document`

A native app has no web page inside, so `window` and `document` do not exist there. The build makes
these work anyway, written just like this:

- `window.addEventListener`, `window.removeEventListener`, `window.matchMedia`, `window.navigator`,
  `window.innerWidth`, `window.innerHeight`
- `document.addEventListener`, `document.removeEventListener`, `document.visibilityState`,
  `document.hidden`

Don't check for them with `typeof window !== 'undefined'`: that is false in a native app, so the code
after it is skipped. Put browser-only code in an effect instead, which never runs on the server.

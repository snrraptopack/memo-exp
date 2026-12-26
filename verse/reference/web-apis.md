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
| `localStorage` | yes; [`storage`](../writing/storage.md) keeps values other than text too |
| `document.cookie` | [yes](../features/sign-in.md) |
| `document.documentElement` | [its attributes, classes and variables](../writing/html.md#a-theme-on-html) |
| `document.querySelector`, `getElementById` | by a tag, class, id or attribute |
| `append`, `before`, `textContent`, `children`, `dataset`, `classList`, `closest` and the like | [yes](../writing/components.md#reach-an-element) |
| `getBoundingClientRect`, `offsetWidth`, `offsetHeight` | [as last shown](../writing/components.md#where-an-element-is) |
| `getComputedStyle` | no; an element's own `style` is there |
| `ResizeObserver`, `performance.now()` | yes |
| `IntersectionObserver`, `MutationObserver` | no |
| `indexedDB`, `Worker`, `EventSource`, `XMLHttpRequest`, `BroadcastChannel` | no |
| `import()` | no |
| `<svg>` | [yes](../writing/components.md#icons-and-drawings) |
| `<canvas>`, in 2D | [yes](../writing/html.md#draw-on-a-canvas); WebGL no |
| `new Image()`, `createImageBitmap()`, `document.fonts.load()` | [yes, for a canvas](../writing/html.md#draw-on-a-canvas) |
| `<a download>` | [yes](../writing/html.md#let-a-person-keep-a-file) |
| HTML tags, forms among them | [most of them](../writing/html.md) |
| `<dialog>`, `<audio>` | [yes](../writing/html.md#dialogs-and-questions) |
| `<iframe>`, `<table>` | no; there is [`WebView`](./components.md) |
| `MediaRecorder`, `getUserMedia`, `AudioContext`, `RTCPeerConnection` | no |
| `innerHTML` | only for one `<svg>` |
| `confirm`, `alert` | [yes](../writing/html.md#dialogs-and-questions); `prompt` no |

## Packages

Packages from npm go into the app like your own code. Whether one works depends on what it does. These were tried on the
desktop:

| It | Works | For example |
| --- | --- | --- |
| works something out | yes | `date-fns`, `dayjs`, `zod`, `clsx`, `nanoid`, `marked` |
| moves or measures the page | no | `gsap`, `animejs`, `embla-carousel`, `@floating-ui/dom`, `canvas-confetti` |

The second kind asks for `window` itself and for `getComputedStyle`. **`gsap` says nothing**: it runs, and nothing moves. `animejs` stops
the whole app as it opens. Use [`animate()`](../writing/motion.md#from-code) or CSS, and for a finger
[the small function here](../writing/web-first.md#drag-and-swipe).

Two things in a pattern are not known: the flag `d`, and `\p{…}` or `\-` in one made from a text, `new RegExp('\\p{L}', 'u')`.
Written as `/\p{L}/u`, it works.

## `window` and `document`

A native app has no web page inside, so `window` and `document` do not exist there. The build makes
these work anyway, written just like this:

- `window.addEventListener`, `window.removeEventListener`, `window.matchMedia`, `window.navigator`,
  `window.innerWidth`, `window.innerHeight`
- `document.addEventListener`, `document.removeEventListener`, `document.visibilityState`,
  `document.hidden`, `document.documentElement`, `document.querySelector`, `document.querySelectorAll`,
  `document.getElementById`, `document.createElement`, `document.body`, `document.fonts` with a `<canvas>`

Don't check for them with `typeof window !== 'undefined'`: that is false in a native app, so the code
after it is skipped. Put browser-only code in an effect instead, which never runs on the server.

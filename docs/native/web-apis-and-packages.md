# Web APIs, DOM & npm Packages

**Standard browser globals work out of the box.** `window`, `document`, `navigator`, `fetch`, `WebSocket`, `URL`, `Blob`, `File`, `FormData`, `AbortController`, `localStorage`, `document.cookie`, `Intl`, `crypto.randomUUID()`, DOM observers, and standard element APIs are all real objects on the native main thread — and larger subsystems are automatically tree-shaken out unless your app or a dependency uses them.

For core refs and effect patterns, see [Refs](../refs.md), [Effects](../effects.md), and [Event modifiers](../event-modifiers.md).

---

## The few Web APIs not available yet

Instead of listing dozens of APIs that already work as expected, here is the short list of browser APIs that are **not** available on native yet and what to use instead:

| Unavailable on native | Use instead |
| --- | --- |
| `Worker`, `BroadcastChannel`, `requestIdleCallback` | Main-thread async code / `setTimeout` |
| `sessionStorage`, `indexedDB`, `caches` | `localStorage` or server data with `keepData: true` |
| `EventSource`, `XMLHttpRequest` | `fetch` streams or [live server functions](../server-live.md) |
| `MediaRecorder`, `getUserMedia`, `AudioContext`, `RTCPeerConnection` | `<video>`/`<audio>` on Android |
| WebGL on the desktop ([Android has it](./ui-and-styling.md#webgl-and-threejs)) | 2D `<canvas>` |
| `crypto.subtle` | Server-side cryptography (`crypto.randomUUID()` and `getRandomValues()` work natively) |
| `prompt()`, `window.open()`, `window.print()` | `<dialog>` with an `<input>`, or `<a href="https://...">` |
| `innerHTML` (for arbitrary HTML), `outerHTML`, `attachShadow`, `contentEditable` | Auwla components (single `<svg>` in `innerHTML` works) |
| Computed `import(variablePath)` | Literal paths: `import('./feature')` (bundled eagerly, executed lazily) |
| `document.startViewTransition()` | [`<Transition>`](../view-transitions.md) / `createTransition()` |

> **Full-stack SSR reminder:** `typeof window !== 'undefined'` is `true` in **both** browsers and native apps, and `false` during SSR on your server. Always access `window`/`document` inside `$effect` or event handlers, and use [`.native.ts` files](./device-apis.md#platform-specific-files-native) only when browser and native code genuinely differ.

---

## Three native DOM nuances to know

Nearly all everyday `window`, `document`, element, and observer calls (`matchMedia`, `querySelector`, `classList`, `dataset`, `scrollTo`, `focus`, `dispatchEvent(new CustomEvent(...))`, `IntersectionObserver`, `ResizeObserver`, `MutationObserver`) behave just like a browser. Keep three small details in mind:

### 1. Measuring layout (`getBoundingClientRect`)

On native, `getBoundingClientRect()`, `offsetWidth`, and `offsetHeight` return the **last committed layout** rather than forcing a synchronous reflow. After changing text or classes, wait two frames — or observe size reactively with `ResizeObserver`:

```tsx
export function AutoSizedChart({ values }: { values: number[] }) {
  let box: HTMLDivElement | undefined;
  let width = 0;

  $effect(() => {
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
    });
    observer.observe(box);
    return () => observer.disconnect();
  });

  return (
    <div class="chart" ref=box>
      for (const [i, value] of values.entries()) {
        <span key=i style="width: {(width * value) / 100}px" />
      }
    </div>
  );
}
```

(Scrolling is immediate: after `list.scrollTop = 200`, the very next line sees the updated coordinates.)

### 2. `getComputedStyle(element)`

Returns `transform`, `opacity`, `width`, `height`, `color`, `background-color`, `filter`, `direction`, `padding*`, `margin*`, `border*`, `border-radius`, and CSS custom properties (`getPropertyValue('--accent')`). Properties outside that set (such as `display`, `position`, or `font-size`) return `''` unless set inline via `element.style`.

### 3. `window.addEventListener` and runtime styles

- Always use `window.addEventListener('resize', fn)` rather than `window.onresize = fn`.
- Styles appended dynamically with `document.head.append(style)` do not apply on native — import `.css` files statically instead.

---

## Using npm packages

Plain JS/TS libraries and DOM libraries that use standard Web APIs work directly in native builds. Packages verified unchanged on both desktop and Android include `date-fns`, `dayjs`, `zod`, `clsx`, `nanoid`, `marked`, `gsap`, `animejs`, `canvas-confetti`, `embla-carousel`, and `@floating-ui/dom`.

```tsx
import EmblaCarousel from 'embla-carousel';

export function Carousel({ slides }: { slides: string[] }) {
  let viewport: HTMLDivElement | undefined;

  $effect(() => {
    if (!viewport) return;
    const embla = EmblaCarousel(viewport);
    return () => embla.destroy();
  });

  return (
    <div class="viewport" ref=viewport>
      <div class="track">
        for (const slide of slides) {
          <div key=slide class="slide">slide</div>
        }
      </div>
    </div>
  );
}

<style>
  .viewport { overflow: hidden; touch-action: pan-y; }
  .track { display: flex; }
  .slide { flex: 0 0 100%; height: 200px; }
</style>
```

Keep four quick habits when pulling in npm packages:

- **Import inside your components/modules**, not only in `main.ts` (the native entry starts at your root component).
- **Import package CSS explicitly** (`import 'some-pkg/style.css';`).
- **Return a cleanup callback from `$effect`** so kept-alive pages cleanly tear down and re-initialize instances.
- **Test with `npx auwla desktop` first** — if a package touches an unsupported global (like `Worker`), it prints the exact missing name immediately. Note that regex literals like `/\p{L}/u` are lowered automatically, whereas runtime `new RegExp('\\p{L}', 'u')` and the `/d` flag are not supported.

---

## Mobile performance tips

Phones execute JavaScript several times slower than desktop machines. Four habits keep apps responsive at 60fps:

1. **Query your data, not the DOM, inside long lists.** Keyed `for` lists virtualize automatically; calling `list.querySelectorAll(...)` or reading `list.children` forces every off-screen row to materialize.
2. **Precompute sorting, filtering, and grouping when data changes** (and keep large stores as plain objects with functions beside them) rather than recomputing inside every render.
3. **Format dates and numbers once per item** when creating or loading rows rather than inside each row component.
4. **Update `<canvas>` and drag transforms directly on input** (`element.style.transform = ...`, incremental cell draws) instead of triggering full redraws through reactive state on every pointer pixel.

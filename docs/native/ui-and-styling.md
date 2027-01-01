# HTML, Styling, Forms, Media & Motion

Write the same HTML, modern CSS, forms, `@event` modifiers, and animations you use on the web. **Almost everything works as-is** on desktop and Android — `@auwla/universal` translates your markup and stylesheets into real native views and layout automatically, while leaving your browser build untouched.

For core authoring guides, refer to [Styling](../styling.md), [Two-way bindings](../bind.md), [Events](../events.md), [Event modifiers](../event-modifiers.md), [Conditionals and lists](../conditionals-and-lists.md), [Transitions and animations](../view-transitions.md), and [Images, fonts and site files](../assets.md). This page focuses on native ergonomics and the **few differences** worth knowing.

---

## Standard HTML works out of the box

You never import `<View>` or `<Text>` wrappers. Semantic HTML — layout containers, typography, lists (with `list-style` and `::marker`), buttons, links, [`<table>`](#tables), [`<progress>` and `<meter>`](#progress-bars-and-meters), `<details>`/`<summary>`, `<dialog>`, forms, `<img>`, inline `<svg>`, 2D `<canvas>`, and (on phones) `<video>`, `<audio>`, and `<iframe>` — all compile directly to native elements.

A few tags, such as `<embed>` and `<object>`, have no native counterpart yet. If you use one, the build prints the exact file and line.

### Tables

Write a `<table>` as you would for a browser. All rows get the same columns, each as wide as its content needs. `colspan`, `rowspan`, `<col>`, `<caption>`, `border-collapse`, `border-spacing` and `table-layout: fixed` work.

A table is often wider than a phone. Put it in a box that scrolls sideways, and say in the cells what has to stay on one line:

```tsx
export function Prices() {
  return (
    <div class="wide">
      <table>
        <tbody>
          <tr><th>"Room"</th><th>"Monday to Thursday"</th><th>"Friday to Sunday"</th></tr>
          <tr><td>"Garden"</td><td>"GHS 480 a night"</td><td>"GHS 620 a night"</td></tr>
        </tbody>
      </table>
    </div>
  );
}

<style>
  .wide { overflow-x: auto; }
  .wide th, .wide td { padding: 8px 12px; white-space: nowrap; }
</style>
```

### Progress bars and meters

A `<progress>` shows how far something has come. Give it the `value` that is done and the `max` there is to do. Without a `value` nobody knows how far it is, and the bar moves until you give it one:

```tsx
export function Upload() {
  let sent: number | undefined;
  let total = 12;

  return (
    <section>
      <label>"Your photos" <progress class="sent" value={sent} max={total} /></label>
      <button @click={sent = (sent ?? 0) + 1}>"Send one"</button>
    </section>
  );
}

<style>
  .sent { width: 100%; accent-color: #1098ad; }
</style>
```

A `<meter>` shows how much there is of something, such as the space used on a disk: `<meter value={used} low={0.5} high={0.8} optimum={0} />`. The bar is green in the part where `optimum` is, yellow one part further, and red in the third.

For a look of your own, set `appearance: none` and style the parts of the bar. Browsers have two sets of names for them, so a web app writes both, and a native app takes either:

```css
.sent { appearance: none; height: 12px; border: none; border-radius: 6px; background: #e9ecf4; overflow: hidden; }
.sent::-webkit-progress-bar { background: #e9ecf4; }
.sent::-webkit-progress-value { background: #7048e8; }
.sent::-moz-progress-bar { background: #7048e8; }
```

---

## Forms, `bind`, and mobile keyboards

Standard HTML forms, [`bind`](../bind.md), [`$forms`](../data.md#forms-with-forms), and [`@event` modifiers](../event-modifiers.md) work identically across web, desktop, and Android:

```tsx
import { signIn } from '#server-functions/auth';

export function SignInForm() {
  let email = '';
  let bio = '';
  let emailInput: HTMLInputElement | undefined;

  const form = $forms(async (fields: FormData) => {
    await signIn(String(fields.get('email')), String(fields.get('password')));
  });

  return (
    <form @submit={form.submit}>
      <label>
        "Email"
        <input
          ref=emailInput
          name="email"
          type="email"
          enterkeyhint="next"
          autocapitalize="none"
          autocorrect={false}
          spellcheck={false}
          placeholder="you@example.com"
          required
          bind=email
        />
      </label>

      <label>
        "Password"
        <input name="password" type="password" enterkeyhint="done" required />
      </label>

      <label>
        "Bio"
        <textarea class="bio" placeholder="A short note…" bind=bio />
      </label>

      <button type="submit" disabled={form.pending}>
        "Sign in"
      </button>
    </form>
  );
}

<style>
  .bio {
    field-sizing: content;
    min-height: 48px;
    max-height: 160px;
  }

  input::placeholder,
  textarea::placeholder {
    color: #71717a;
  }

  input,
  textarea {
    caret-color: #2563eb;
  }
</style>
```

A few native form details to keep in mind:

- **All standard input types work:** `text`, `password`, `email`, `number`, `tel`, `search`, `url`, `checkbox`, `radio`, `range`, `color`, `file`, and `hidden` (including `accent-color`, `<fieldset disabled>`, `<select>` with `multiple`, and `bind`).
- **Auto-growing textareas:** Use CSS `field-sizing: content` with `min-height` and `max-height` rather than measuring `textarea.scrollHeight` (which is `NaN` on native).
- **Enter & keyboard focus:** Pressing Enter in an `<input>` submits its `<form>` and keeps the keyboard open (call `inputEl?.blur()` to dismiss it, `inputEl?.focus()` to open it). On phones, soft keyboards only report Enter to `keydown`, not arbitrary keys.
- **Placeholder styling:** On Android, `::placeholder` honors `color`, `font-size`, `font-weight`, `font-style`, and `font-family`; `caret-color` styles the cursor.

---

## Scrolling, pull-to-refresh, and swipeable pages

A page taller than the screen scrolls automatically. For a scrollable region inside a page, give it a bounded height (such as `flex: 1; min-height: 0` in a flex column) and `overflow-y: auto` (or `overflow-x: auto`):

```tsx
export function ChannelList({
  rooms,
  onReload,
}: {
  rooms: { id: string; name: string }[];
  onReload: () => Promise<void>;
}) {
  return (
    <main class="shell">
      <header class="bar"><h1>"Channels"</h1></header>

      <ul class="list" onRefresh={onReload}>
        for (const room of rooms) {
          <li key={room.id} class="row">room.name</li>
        }
      </ul>
    </main>
  );
}

<style>
  .shell { display: flex; flex-direction: column; height: 100%; }
  .list { flex: 1; min-height: 0; overflow-y: auto; }
</style>
```

- **Automatic long-list virtualization:** Keyed `for` lists inside any scrollable page or `overflow-y: auto` container automatically render only the rows near the viewport — a 2,000-row list opens as fast as 20 rows, preserves row state, and anchors scroll position when items are prepended.
- **Pull to refresh (`onRefresh`):** The one Auwla-specific attribute on `overflow-y: auto` containers. On Android, pulling down at the top shows a native spinner until the returned Promise resolves. Provide a button fallback for web and desktop.
- **Swipeable pages (`scroll-snap`):** Standard CSS `scroll-snap-type`, `scroll-snap-align`, `scroll-snap-stop`, `scroll-padding`, and `scroll-margin` work natively on scrollable boxes:

```tsx
export function OnboardingSlides() {
  let page = 0;
  let track: HTMLDivElement | undefined;

  function syncPage() {
    if (!track || track.clientWidth === 0) return;
    page = Math.round(track.scrollLeft / track.clientWidth);
  }

  function next() {
    track?.scrollTo({ left: (page + 1) * track.clientWidth, behavior: 'smooth' });
  }

  return (
    <section>
      <div ref=track class="slides" @scroll.passive=syncPage>
        <div class="slide">"Welcome"</div>
        <div class="slide">"Write as one"</div>
        <div class="slide">"Ready to go"</div>
      </div>
      <p>"Page {page + 1} of 3"</p>
      <button @click=next>"Next"</button>
    </section>
  );
}

<style>
  .slides {
    display: flex;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
  }
  .slide {
    flex: 0 0 100%;
    scroll-snap-align: start;
    scroll-snap-stop: always;
  }
</style>
```

---

## Dialogs, bottom sheets, menus, and `confirm()`

Native `<dialog>` renders above the entire page with `::backdrop`, closes via `<form method="dialog">`, `dialog.close()`, the Android back button (`onCancel`), or tapping outside (`closedby="any"`). Position it with `margin: auto 0 0` for a bottom sheet that automatically lifts above the keyboard:

```tsx
export function ComposeSheet() {
  let sheet: HTMLDialogElement | undefined;
  let draft = '';

  return (
    <div>
      <button @click={sheet?.showModal()}>"New note"</button>

      <dialog ref=sheet class="sheet" aria-label="New note" closedby="any">
        <form method="dialog">
          <h2>"Write a note"</h2>
          <input autofocus bind=draft placeholder="What's on your mind?" />
          <div class="actions">
            <button value="cancel">"Cancel"</button>
            <button value="save">"Save"</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

<style>
  .sheet {
    width: 100%;
    max-width: none;
    margin: auto 0 0;
    padding: 24px 20px max(24px, env(safe-area-inset-bottom));
    border: 0;
    border-radius: 24px 24px 0 0;
    animation: rise 240ms ease;
  }

  .sheet::backdrop {
    background-color: rgba(0, 0, 0, 0.45);
  }
</style>

<style global>
  @keyframes rise {
    from { transform: translateY(100%); }
    to { transform: translateY(0%); }
  }
</style>
```

- **Popovers & dropdown menus:** [`@click.outside`](../event-modifiers.md#lifecycle-and-dom-listener-modifiers) works on native just like on the web — no manual `document.addEventListener` needed:

```tsx
export function ActionMenu({ onArchive }: { onArchive: () => void }) {
  let open = false;

  function archive() {
    open = false;
    onArchive();
  }

  return (
    <div class="menu-wrap">
      <button @click={open = !open}>"More"</button>
      if (open) {
        <div class="menu" @click.outside={open = false}>
          <button @click=archive>"Archive"</button>
        </div>
      }
    </div>
  );
}
```

- **`confirm()` and `alert()`:** Both work without blocking the native UI thread — Auwla rewrites functions calling them into `async`/`await` at build time. (Exported functions that return a value after calling `confirm()` must already be `async`. Use a `<dialog>` instead of `prompt()`.)

---

## Touch, gestures, and drag/swipe with `@event` modifiers

All standard DOM events and [`@event` modifiers](../event-modifiers.md) work natively:
- Use `@click` for taps and `@contextmenu.prevent` for long-press on phones / right-click on desktop.
- Use Pointer Events (`@pointerdown`, `@pointermove`, `@pointerup`, `@pointercancel`) with `setPointerCapture()` and CSS `touch-action` so the exact same gesture works with both a finger and a mouse.

Using `.if(...)` guards keeps drag and swipe components concise with zero manual `addEventListener` boilerplate:

```tsx
export function SwipeRow({ text, onDone }: { text: string; onDone: () => void }) {
  let row: HTMLLIElement | undefined;
  let pointerId: number | undefined;
  let startX = 0;
  let dx = 0;

  function begin(e: PointerEvent) {
    pointerId = e.pointerId;
    startX = e.clientX;
    dx = 0;
    row!.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent) {
    dx = e.clientX - startX;
    row!.style.transform = `translateX(${dx}px)`;
  }

  async function end(cancelled: boolean) {
    pointerId = undefined;
    const targetX = !cancelled && dx > 120 ? row!.offsetWidth : 0;
    row!.style.transform = `translateX(${targetX}px)`;
    await row!.animate(
      { transform: [`translateX(${dx}px)`, `translateX(${targetX}px)`] },
      { duration: 180, easing: 'ease-out' },
    ).finished;
    if (targetX > 0) onDone();
  }

  return (
    <li
      ref=row
      class="row"
      @pointerdown.if(pointerId === undefined)={begin($event)}
      @pointermove.if($event.pointerId === pointerId)={move($event)}
      @pointerup.if($event.pointerId === pointerId)={end(false)}
      @pointercancel.if($event.pointerId === pointerId)={end(true)}
    >
      <span>text</span>
      <button @click.stop={onDone()}>"Done"</button>
    </li>
  );
}

<style>
  .row {
    display: flex;
    justify-content: space-between;
    touch-action: pan-y; /* keeps vertical list scrolling smooth while swiping sideways */
    user-select: none;
  }
</style>
```

- Use `touch-action: pan-y` on horizontally swipeable rows and `touch-action: none` on free-drag surfaces or drawing canvases.
- Update `element.style.transform` directly during `move` for 60fps gestures, and commit reactive state on `end`.
- Always provide an accessible button (like `<button @click.stop={onDone()}>`) alongside swipe gestures, and never rely on `:hover` for essential actions.

---

## Images, SVG, 2D canvas, video, and iframes

- **Images (`<img>`):** Imported assets and `public/` paths work identically to [Images, fonts and site files](../assets.md), including SVG files in `<img>` and authenticated `/media/...` URLs from your server. Always give images an explicit size (`width`/`height` or CSS), since native images have zero size until loaded.
- **Inline `<svg>`:** Works with CSS `fill`, `stroke`, `currentColor`, CSS variables, reactive shapes, animations, `<text>` (in the page's font, with bold words and `<tspan>` parts), and `<image>`. Put `@click` on the `<svg>` or its parent `<button>` (individual shapes don't receive events), and give `<svg>` a `width` (height follows `viewBox`).
- **2D `<canvas>`:** Full 2D context (`getContext('2d')`, shapes, text, images, gradients, patterns, shadows, clips, blend modes, pixel access, `toDataURL()`, `toBlob()`). Set `touch-action: none` on interactive canvases and draw incrementally on change rather than repainting the entire canvas inside `$effect`. (Canvas `filter` is not supported yet.) On the desktop, `await document.fonts.load('16px Inter')` before `measureText()`, `getImageData()` or `toDataURL()` with a font of your own.
- **WebGL `<canvas>`:** `getContext('webgl2')` and `getContext('webgl')` work on Android, and so do libraries such as three.js. See [WebGL and three.js](#webgl-and-threejs) below.
- **`<video>`, `<audio>`, and `<iframe>`:** Work on Android and the iPhone (not yet on desktop). Native `controls` aren't drawn, so wire your own buttons via a `ref` (`play()`, `pause()`, `currentTime`, `duration`, `@play`, `@pause`, `@timeupdate`, `@ended`). Use HTTPS URLs for `<video src="https://...">`.

### WebGL and three.js

WebGL is how a web page draws with the graphics chip: 3D scenes, effects over a picture, charts with very many points. You ask a `<canvas>` for it, and most people then let a library such as [three.js](https://threejs.org) do the drawing. The same code runs in the browser and in your Android app. There is no setting to turn on and no Java to write: the build sees that your app, or a package it uses, asks for WebGL, and adds the part that draws. An app without WebGL does not get that part.

```sh
bun add three
```

```ts
// spinning-box.ts: plain three.js, as in its own documentation
import * as THREE from 'three';

export function spinningBox(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  // As many pixels as the screen really has, or the box looks soft on a phone.
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(300, 300);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.z = 5;

  const light = new THREE.DirectionalLight('white', 3);
  light.position.set(2, 3, 4);
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 'tomato' }));
  scene.add(light, box);

  renderer.setAnimationLoop((time: number) => {
    box.rotation.y = time / 1000;
    renderer.render(scene, camera);
  });

  // Stops the loop and gives the graphics memory back.
  return () => {
    renderer.setAnimationLoop(null);
    renderer.dispose();
  };
}
```

```auwla
import { spinningBox } from './spinning-box';

export function App() {
  let canvas: HTMLCanvasElement | undefined;

  // Runs once the canvas is on the page. What it returns runs as the component leaves.
  $effect(() => spinningBox(canvas!));

  return <canvas ref=canvas />;
}
```

**What to know:**

- **Where it works:** in browsers and on Android. On the desktop (`auwla desktop`) `getContext('webgl2')` gives `null`, as in a browser without it, so show something else there: `if (canvas.getContext('webgl2') === null) { … }`.
- **What it is for:** a product to turn around, a chart, an effect, a small scene. Your JavaScript runs on the phone's main thread, which also moves your pages, so a scene with hundreds of separate objects gets slow. Draw many equal things as one (`THREE.InstancedMesh`), and let the loop stand still while nothing moves. For a big game, or for augmented reality, use an engine made for that.
- **The first picture takes a moment,** as the phone prepares each kind of material when it is first drawn.
- **Maps:** MapLibre and Mapbox also need a `Worker`, which a native page does not have, so they do not work yet.
- **A `<video>` cannot be a texture.** An `<img>`, `new Image()`, another `<canvas>` and `ImageData` can.

---

## Modern CSS and fonts — what differs

Write `<style>`, `<style global>`, CSS variables, nested CSS, `@layer`, `:has()`, `:not()`, `@media`, `@container`, Flexbox, Grid, `calc()`/`clamp()`, `oklch()`/`color-mix()`, gradients, `mask-image`, `backdrop-filter: blur()`, Google Fonts, and local `@font-face` / `@fontsource` just as in [Styling](../styling.md). Fonts are automatically bundled into the app for offline use (prefer variable fonts so every `font-weight` renders accurately).

**Only a few CSS nuances differ from browsers:**

- **No margin collapsing:** Adjacent vertical margins both apply. Prefer `margin: 0` and Flexbox/Grid `gap`.
- **Desktop `backdrop-filter: blur()`:** Blurs on Android and in browsers, while desktop renders the box background without blur — use a legible opacity like `rgba(255, 255, 255, 0.8)`.
- **Package CSS:** Import third-party CSS directly (`import 'pkg/style.css';`). Styles injected at runtime via `document.head.append(style)` do not apply on native.
- **Colors of text change at once:** a `transition` of `color` is left out. One of `background-color` works.
- **Italic letters** are the upright ones, slanted, also in a font with its own italics. `ch` counts as 0.6 of the letters' size.
- **`position: sticky`** keeps to `top`, and not to `bottom`.
- **`translate`, `rotate`, `scale` and `transform` move together:** a `transition` of one of them moves all four in the same time.
- **A paused animation** shows its start, also with a negative `animation-delay`.
- **Build-time CSS notices:** Rather than failing silently, `auwla desktop` and `auwla android` print the exact file and line for any declaration that won't render as written (such as `columns`, `float`, `mix-blend-mode`, `subgrid`, or `border-image`). See [Current gaps](./config-and-cli.md#current-gaps).

---

## Screen edges, safe areas, and the keyboard

By default (`edgeToEdge: false`), your page sits cleanly between the status and navigation bars, colored by `background` in `native.config.ts`.

To draw headers or full-bleed photos behind the system bars, enable `edgeToEdge: true` in `native.config.ts` and pad with standard CSS safe-area environment variables (which evaluate to `0` on desktop so the same CSS works everywhere):

```css
.header {
  background-color: #18181b;
  padding-top: calc(env(safe-area-inset-top) + 12px);
}

.bottom-bar {
  /* Use max() so tall home-indicator bars don't double-pad */
  padding-bottom: max(12px, env(safe-area-inset-bottom));
}
```

- With `edgeToEdge: true`, Android automatically switches status bar icons between light and dark to stay readable over your page. Without `edgeToEdge`, set `color-scheme: dark` on `:root[data-theme='dark']` or use `<meta name="theme-color" content="#18181b" />` in `<head>`.
- **Keyboard avoidance is automatic:** the viewport resizes when the keyboard opens so bottom fields and sheets stay visible.

---

## Motion and accessibility

- **Page transitions:** Android automatically slides between pages (links inside `<nav>` or `role="navigation"` switch immediately). To use one custom transition across web, desktop, and Android, wrap your routes in [`<Transition>`](../view-transitions.md) (or use `createTransition()` locally).
- **Animations:** CSS `transition`, `animation` + `@keyframes` (in `<style global>`), [`leave`](../conditionals-and-lists.md#animating-an-element-as-it-leaves), and `element.animate()` all run natively and respect `@media (prefers-reduced-motion: reduce)`.
- **Accessibility:** Semantic tags (`<button>`, `<h1>`, `<input type="checkbox">`, `<summary>`), `alt`, `role`, `aria-label`, `aria-hidden`, `aria-checked`, `aria-selected`, and `aria-expanded` map directly to Android TalkBack.

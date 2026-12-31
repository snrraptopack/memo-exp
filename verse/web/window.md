# `window`

`window` is the global object, as in a browser: `window.fetch` and `fetch` are the same.

| Name | What it gives |
| --- | --- |
| `innerWidth`, `innerHeight` | the size of the app, in CSS pixels |
| `outerWidth`, `outerHeight`, `screen.width`, `screen.height` | the same |
| `devicePixelRatio` | how many pixels of the screen make one of CSS |
| `matchMedia(query)` | whether something holds, and an event when that changes |
| `addEventListener(type, …)` | [events of the whole app](#events) |
| `scrollTo()`, `scrollBy()`, `scrollY` | [the page's scrolling](#scrolling) |
| `getComputedStyle(element)` | [how an element looks](#how-an-element-looks) |
| `location` | [the page shown](#location) |
| `self`, `parent`, `top` | `window` itself |

## The size of the app

A phone is turned, a desktop window is dragged. Use `@media` where styles are enough. Where the page itself differs, `matchMedia` tells
you once, at the width where it matters:

```auwla
export function Layout() {
  let wide = false;

  $effect(() => {
    const query = window.matchMedia('(min-width: 600px)');
    const read = () => { wide = query.matches; };
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  });

  return (
    <div class="layout">
      if (wide) {
        <aside>"The list stays beside the note"</aside>
      }
      <main>"The note"</main>
    </div>
  );
}
```

It knows `min-width`, `max-width`, `min-height`, `max-height`, `(width >= 600px)`, `orientation` and `prefers-color-scheme`, joined with
`and`, and for [a title bar of your own](../../docs-next/native/desktop.md#your-own-title-bar) `display-mode` and `display-state`. For
any other question, `matches` is false.

For each new size, listen for `resize`:

```ts
window.addEventListener('resize', () => {
  columns = Math.floor(window.innerWidth / 160);
});
```

The keyboard is no new size: the page gets room for it by itself. See [Screen edges](../writing/screen-edges.md).

## Events

| Event | When |
| --- | --- |
| `resize` | the app has another size |
| `online`, `offline` | the network came or went; see [Being offline](../features/offline.md) |
| `languagechange` | the person reads another language now |
| `scroll` | the page itself was scrolled |
| `click`, `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `touchstart` and the like | anywhere in the app, after the elements |
| your own | [`dispatchEvent`](./elements.md#events-of-your-own), when it bubbles |

`window.onresize = …` is not known. Use `addEventListener`. Leaving the app and coming back is an event of
[`document`](./document.md#events). `load`, `beforeunload` and `pagehide` never come.

## Scrolling

A page taller than the screen scrolls by itself, and `window` moves it:

```ts
window.scrollTo({ top: 0, behavior: 'smooth' });
```

`window.scrollY` says how far down it is, and `document.documentElement.scrollHeight` how tall the whole page is. An element with `overflow: auto` has its own `scrollTop` and `scrollTo()`.

## How an element looks

```ts
const style = getComputedStyle(card);
style.opacity;                       // '0.5'
style.transform;                     // 'matrix(1, 0, 0, 1, 50, 0)'
style.getPropertyValue('--accent');  // '#1f6feb'
```

It answers for what most code asks for: `transform`, `opacity`, `width`, `height`, `color`, `background-color`, `filter`, `direction`, each
`padding`, `margin`, `border-…-width`, `border-…-color` and `border-radius`, and your variables.

- **For the others you get an empty text**, such as `display`, `position` and `font-size`, unless the element's own `style` says them.
- `width` and `height` are the whole box, with its padding and its edge.
- **It is as last shown.** What a class you have just added changes is there two frames later. What you set in `element.style` is there
  at once.
- For a color that is partly see-through you may get an empty text. Keep such a color in a variable of your own.
- `getComputedStyle(element, '::before')` is always empty.

## Location

`location` is there in an app with [a server](../writing/data-and-server.md). It names the page shown, on that server:

```ts
location.pathname;          // '/r/kitchen'
location.href = '/inbox';   // goes there, as a link does
location.reload();          // starts the page afresh
```

There is no `history`. Use [`navigate()` and links](../writing/pages-and-links.md) to go somewhere, and the phone's back button works by
itself.

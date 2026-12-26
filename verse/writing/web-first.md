# Build it on the web first

Write a normal web app, get it right in a browser, and then add the native config. This page has what to
keep to on the way, so that the last step stays small.

## The order

1. Build the app with [HTML tags](./html.md), CSS and `.auwla` files, and run it with `auwla dev`.
2. Try it at the size of a phone, with touch: the device toolbar in your browser's developer tools. Then try it with a mouse, on a
   wide screen.
3. Add the config:

   ```ts
   // vite.config.ts
   auwla({ clientEntry: 'src/main.ts', universal: true })
   ```

   ```ts
   // native.config.ts
   import { defineNative } from '@auwla/universal/config';

   export default defineNative({
     name: 'Notes',
     id: 'com.example.notes',
     version: '1.0.0',
     icon: 'public/icon-512.png',
   });
   ```

4. Run `auwla desktop` and `auwla android`, and go through the app once more on each.

An app with a server also says [where that is](./data-and-server.md).

## What to keep to

- **Fingers first.** Nothing should need `:hover`, which does nothing in a native app.
- **Pointer events for dragging**, not mouse or touch events, and not the browser's own drag and drop (`draggable`). There is an
  example [below](#drag-and-swipe).
- **Move things with `transform` and `opacity`.** They cost the least, on every target.
- **Set the style yourself while a finger moves**, `element.style.transform = …`. A variable that the page shows is for what changes
  now and then.
- **Look before you add a package.** One that works something out is fine; one that moves or measures the page is not. See
  [Packages](../reference/web-apis.md#packages).
- **Wait a frame before you measure what you just changed.** See [Where an element is](./components.md#where-an-element-is).
- **Leave room at the [edges of the screen](./screen-edges.md)**, for the status bar and the keyboard.

[What does not work yet](../reference/limits.md) has what to use instead of the rest.

## Drag and swipe

One small function follows a finger or a mouse, for anything that is dragged:

```ts
// drag.ts
interface Drag {
  /** How far the finger is from where it began, in pixels. */
  onMove: (dx: number, dy: number) => void;
  /** It let go there. Both are 0 when the browser took the finger, to scroll. */
  onEnd: (dx: number, dy: number) => void;
}

/** `<div ref={drag({ onMove, onEnd })}>` */
export function drag({ onMove, onEnd }: Drag) {
  return (element: Element) => {
    let finger: number | undefined;
    let startX = 0;
    let startY = 0;

    element.addEventListener('pointerdown', (event) => {
      const { pointerId, clientX, clientY } = event as PointerEvent;
      if (finger === undefined) {
        finger = pointerId;
        startX = clientX;
        startY = clientY;
        element.setPointerCapture(pointerId);
      }
    });

    element.addEventListener('pointermove', (event) => {
      const { pointerId, clientX, clientY } = event as PointerEvent;
      if (pointerId === finger) {
        onMove(clientX - startX, clientY - startY);
      }
    });

    for (const type of ['pointerup', 'pointercancel']) {
      element.addEventListener(type, (event) => {
        const { pointerId, clientX, clientY } = event as PointerEvent;
        if (pointerId === finger) {
          finger = undefined;
          const isCancelled = type === 'pointercancel';
          onEnd(isCancelled ? 0 : clientX - startX, isCancelled ? 0 : clientY - startY);
        }
      });
    }
  };
}
```

A row that is swiped to the right to finish it. Let go too early, and it goes back:

```auwla
import { drag } from './drag';

export function NoteRow({ text, onDone }: { text: string; onDone: () => void }) {
  let row: HTMLLIElement | undefined;
  let at = 0;

  const swipe = drag({
    onMove: (dx) => {
      at = dx;
      row!.style.transform = `translateX(${dx}px)`;
    },
    onEnd: async (dx) => {
      const to = dx > 120 ? row!.offsetWidth : 0;
      row!.style.transform = `translateX(${to}px)`;
      await row!.animate(
        { transform: [`translateX(${at}px)`, `translateX(${to}px)`] },
        { duration: 180, easing: 'ease-out' },
      ).finished;
      if (to > 0) {
        onDone();
      }
    },
  });

  return <li class="row" ref={[row, swipe]}>text</li>;
}

<style>
  .row {
    touch-action: pan-y;
    user-select: none;
  }
</style>
```

- **`touch-action` says which way is yours.** `pan-y` leaves up and down to the page, so a list of these rows still scrolls. For
  something that goes anywhere, such as a card or a sticker, write `none`.
- **`pointercancel` is not a drop.** It comes when the page began to scroll instead. Put the thing back.
- **To drop something on a place**, compare `clientX` and `clientY` with that place's `getBoundingClientRect()`.
- **Give the same action a button or a key too.** Not everyone can swipe.

# Events

What a person does to your app arrives as the web's own events, on every target. [Elements](../web/elements.md#events) has all of them.

## Pressing something

Use a `<button>`, so a screen reader and a keyboard know it is one. `onClick` works on any other element too.

```auwla
<button class="send" disabled={sending} onClick=send>"Send"</button>
```

`disabled` stops the events. Style it with `.send:disabled`.

## A long press

For a **long press**, use `onContextMenu`. On a phone it is a finger held down; in a desktop browser it
is the right mouse button. In a browser, call `event.preventDefault()` in it, or the browser's own menu
opens too.

## Dragging and swiping

Follow the pointer events. One small function does it for every target: [Drag and swipe](./web-first.md#drag-and-swipe).

For pages that are swiped, and a list that is pulled down, there is less to do: [Scrolling](./scrolling.md).

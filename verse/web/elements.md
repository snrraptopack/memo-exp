# Elements

An element of the page has what it has in a browser. This page says how to get one, what you can do with it, and what differs.

## Get one

`ref` gives you the element itself, once it is on the page:

```auwla
export function Search() {
  let field: HTMLInputElement | undefined;

  return (
    <div>
      <input ref=field placeholder="Search" />
      <button onClick={() => field?.focus()}>"Search"</button>
    </div>
  );
}
```

Elsewhere on the page, use [`document.querySelector`](./document.md#find-an-element).

## Read and change it

| To | Use |
| --- | --- |
| change its look | `classList`, `style`, `style.setProperty('--x', …)` |
| read or set an attribute | `getAttribute`, `setAttribute`, `toggleAttribute`, `dataset`, `id`, `title`, `hidden`, `tabIndex` |
| read or set its words | `textContent`, `innerText` |
| look around it | `parentElement`, `children`, `firstElementChild`, `nextElementSibling`, `closest()`, `contains()`, `matches()`, `querySelector()` |
| put something in, or take it out | `append`, `prepend`, `before`, `after`, `replaceWith`, `replaceChildren`, `insertAdjacentElement`, `cloneNode`, `remove` |
| use a field | `value`, `valueAsNumber`, `validity`, `checked`, `disabled`, `focus()`, `blur()`, `select()`, `setSelectionRange()` |
| scroll | `scrollIntoView()`, `scrollTo()`, `scrollBy()`, `scrollTop`, `scrollLeft`, `scrollHeight` |
| move it | [`animate()`](../writing/motion.md#from-code) |

What a timer or an answer from the server changes shows with the next frame, as in a browser.

Let your component's own state decide what it shows. Take an element in hand for what state can't say: the focus, a scroll, a drag.

Not there: `innerHTML` for anything but one `<svg>`, `outerHTML`, `insertAdjacentHTML`, `attachShadow`, `contentEditable`,
`requestFullscreen`, `popover`.

## Where it is

| | |
| --- | --- |
| `getBoundingClientRect()` | where it is on the screen, turned and moved by `transform` as it is seen |
| `offsetWidth`, `offsetHeight` | its size, whatever its `transform` does |
| `clientWidth`, `clientHeight` | the same without its edge |
| `offsetLeft`, `offsetTop` | how far it is from the corner of the page; `offsetParent` is always the page |

In a native app all of them are **as it was last shown**. A browser first works out what you have just changed; a native app does not.
Only a scroll counts at once: after `list.scrollTop = 200`, the next line reads the new places.

```ts
// Not like this: it is as tall as before the text went in.
note.textContent = message;
const { height } = note.getBoundingClientRect();
```

```ts
// Like this: the next frame but one knows the new height.
note.textContent = message;
requestAnimationFrame(() => requestAnimationFrame(() => {
  const { height } = note.getBoundingClientRect();
}));
```

To follow a size, use a [`ResizeObserver`](./observers.md#its-size).

## Events

In a component, write `onClick` and the like: [Events](../writing/events.md). On an element in hand, `addEventListener` takes the same
options as in a browser:

```ts
card.addEventListener('transitionend', finish, { once: true });
panel.addEventListener('click', keep, { capture: true });
```

| Events | They come from |
| --- | --- |
| `click`, `dblclick`, `contextmenu` | a finger or a mouse. `contextmenu` is a finger held down |
| `pointerdown`, `pointermove`, `pointerup`, `pointercancel` | a finger or a mouse. **Use these to follow one** |
| `touchstart`, `touchmove`, `touchend`, `touchcancel` | a finger |
| `mousedown`, `mousemove`, `mouseup`, `mouseenter`, `mouseleave` | a mouse, so never on a phone |
| `input`, `change`, `submit` | fields and forms |
| `focus`, `blur`, `focusin`, `focusout` | fields. The last two bubble |
| `scroll`, `scrollend` | an element that scrolls |
| `animationend`, `transitionend` | CSS and `animate()` |
| `load`, `error` | pictures |

- `setPointerCapture()` keeps a finger for one element: [Drag and swipe](../writing/web-first.md#drag-and-swipe).
- `preventDefault()` in `touchmove` does not stop the page from scrolling. Say it with `touch-action` in your CSS.
- `keydown` comes only for Enter, in a field. `wheel`, `dragstart` and `drop` never come.

## Events of your own

```ts
row.dispatchEvent(new CustomEvent('picked', { bubbles: true, detail: { id: 7 } }));
```

```ts
list.addEventListener('picked', (event) => open((event as CustomEvent).detail.id));
```

With `bubbles`, it goes up to `document` and `window`. `dispatchEvent` gives `false` when a listener called `preventDefault()`.

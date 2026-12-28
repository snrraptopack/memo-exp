# Scrolling

A page taller than the window scrolls as a whole, as in a browser. For a part of it that scrolls by itself, use CSS:

```auwla
<ul class="list">
  for (const room of rooms) {
    <RoomRow key={room.id} room={room} />
  }
</ul>

<style>
  .list { overflow-y: auto; flex: 1; min-height: 0; }
</style>
```

- **It needs an end to scroll within**: a `height`, a `max-height`, or what is left of a column, as above
  ([Layout](./styling.md#layout)).
- `overflow-x: auto` scrolls to the side.
- `scrollTo()`, `scrollBy()`, `scrollIntoView()`, `scrollTop`, `onScroll` and `onScrollEnd` work as on the web.
- However long the list, only the rows near the reader are made: [Long lists](./speed.md#long-lists).

## Pull to refresh

```auwla
<main class="list" onRefresh={() => loadRooms()}>
```

This one is Auwla's own, as HTML has nothing for it. On Android, pulling the content down at its top runs `onRefresh`, and a ring
turns until what it returns is done. So return the promise, or make the function `async`.

- Put it on the box that scrolls, the one with `overflow-y: auto`.
- Nothing is pulled in a browser or on the desktop, so `onRefresh` never runs there. If people need it there too, add a button.

## Pages to swipe between

A row that scrolls to the side, and comes to rest at one of its pages. It is the web's own `scroll-snap`:

```auwla
export function Slides() {
  let page = 0;
  let row: HTMLDivElement | undefined;

  function moved() {
    page = Math.round(row!.scrollLeft / row!.clientWidth);
  }

  function next() {
    row!.scrollTo({ left: (page + 1) * row!.clientWidth, behavior: 'smooth' });
  }

  return (
    <div>
      <div ref=row class="pages" onScroll=moved>
        <Welcome />
        <HowItWorks />
        <Start />
      </div>
      <p>"Page {page + 1} of 3"</p>
      <button onClick=next>"Next"</button>
    </div>
  );
}

<style global>
  .pages { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; }
  .pages > * { flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always; }
</style>
```

- `x mandatory` never leaves it between two pages: let go before the middle, and it goes back. After the middle, or with a quick
  flick, it goes on. With `x proximity` it stays where you let go, unless a page is near. Without `scroll-snap-type` it always stays there.
- `y mandatory` does the same for a box that scrolls down.
- `scroll-snap-stop: always` goes one page on, however hard the swipe is.
- `scroll-snap-align` takes `start`, `center` and `end`. `scroll-padding` and `scroll-margin` keep room beside what it rests at.
- It works for a box that scrolls, and not yet for the page as a whole.

[Slides.auwla](../../examples/parts/src/parts/Slides.auwla) has a dot for each page.

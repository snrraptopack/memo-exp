# Observers

Told when something on the page changes, so that you don't have to look again and again.

| | It tells you |
| --- | --- |
| [`IntersectionObserver`](#seen-on-the-screen) | when an element comes into sight, or leaves it |
| [`ResizeObserver`](#its-size) | when an element has another size |
| [`MutationObserver`](#what-changed-in-it) | when something in an element was added, taken away or changed |

Make them in an `$effect` and stop them with `disconnect()`, as here.

## Seen on the screen

A list that loads more as the person comes near its end:

```auwla
export function Feed({ posts, loadMore }: { posts: string[]; loadMore: () => void }) {
  let end: HTMLDivElement | undefined;

  $effect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMore();
    }, { rootMargin: '0px 0px 400px' });
    observer.observe(end!);
    return () => observer.disconnect();
  });

  return (
    <div>
      for (const post of posts) {
        <p key=post>post</p>
      }
      <div class="end" ref=end></div>
    </div>
  );
}

<style>
  .end { height: 1px; }
</style>
```

- `rootMargin` tells you that much earlier: here 400 pixels before the end shows.
- `threshold: 0.5` waits until half of it shows, and `threshold: [0, 0.5, 1]` tells you at each.
- `root` is an element that scrolls, for what is in it. Without it, the screen counts.
- It looks after a change of the page, a scroll or a new size. **What a CSS animation moves into sight** is noticed at the next of those.
- An element that `overflow: hidden` cuts away counts as seen. One that a scroller hides does not. Give that box as `root` where it
  matters.

## Its size

```auwla
export function Chart({ values }: { values: number[] }) {
  let box: HTMLDivElement | undefined;
  let width = 0;

  $effect(() => {
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
    });
    observer.observe(box!);
    return () => observer.disconnect();
  });

  return (
    <div class="chart" ref=box>
      for (const [index, value] of values.entries()) {
        <span key=index style={{ width: `${(width * value) / 100}px` }}></span>
      }
    </div>
  );
}

<style>
  .chart { display: flex; flex-direction: column; gap: 4px; }
  .chart span { height: 8px; background: tomato; }
</style>
```

`contentRect` is the room inside the padding. `borderBoxSize[0].inlineSize` is the whole width.

## What changed in it

Packages use it. In your own components you know what changes, so you seldom need it:

```ts
const observer = new MutationObserver((records) => {
  for (const { type, addedNodes } of records) {
    if (type === 'childList') count += addedNodes.length;
  }
});
observer.observe(list, { childList: true, subtree: true });
```

All the options work, `attributeFilter` and `attributeOldValue` too. A change of `element.style` is not told of.

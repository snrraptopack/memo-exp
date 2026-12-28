# Styling

Write `<style>` blocks and `class`, as in any Auwla app. [Styling in the Auwla docs](../../docs-next/styling.md)
applies; this page has what is different in a native app.

## The browser's own look

Each tag looks as it does in a browser before you style it: a paragraph has its margins, a button its edge, and padding adds to a
`width`. Most apps begin by taking that away:

```auwla
<style global>
  * { box-sizing: border-box; }

  button {
    margin: 0;
    padding: 0;
    border: 0;
    font: inherit;
    color: inherit;
    background: none;
  }
</style>
```

## Layout

Use flexbox or grid. A box that [scrolls](./scrolling.md) by itself needs a height to scroll in. In a column, `flex: 1` gives it what
is left:

```css
.page { display: flex; flex-direction: column; height: 100%; }
.list { flex: 1; min-height: 0; overflow-y: auto; }
```

## Media queries

`@media` works, so an app can change with the window's size or the person's choice of a dark look:

```css
@media (min-width: 600px) { … }
@media (prefers-color-scheme: dark) { … }
```

In code, ask [`window.matchMedia()`](../web/window.md#the-size-of-the-app).

## Blur what is behind

```css
.bar {
  position: absolute;
  background-color: rgba(255, 255, 255, 0.8);
  backdrop-filter: blur(16px);
}
```

Leave the color see-through, or there is nothing to see. It blurs in a browser and on a phone. A desktop window shows what is behind
sharp, so choose a color that words on the bar can be read on without the blur too: 0.8 rather than 0.3.

Of `backdrop-filter`, only `blur()` works in a native app, and not on a box that scrolls itself: put it on the one around that. A web
page in an `<iframe>` does not show through the blur. Add `-webkit-backdrop-filter` too, for older iPhones.

## One style that changes often

`style` takes inline styles, for something like the width of a progress bar:

```auwla
<div class="bar" style="width: {percent}%;" />
```

It may say anything a rule may, `display` and `overflow` too.

## What works, and what differs

[HTML tags](./html.md#styles) lists the selectors and the styles that work, and what looks different.

# Styling

Write `<style>` blocks and `class`, as in any Auwla app. [Styling in the Auwla docs](../../docs-next/styling.md)
applies; this page has what is different in a native app.

## Sizes

A native view counts its padding and border inside its `width` and `height`. For the same size in a
browser, give the class `box-sizing: border-box`.

## Layout

Use flexbox or grid. Things that must scroll go in a `ScrollView`: `overflow: auto` scrolls on [HTML tags](./html.md) alone, not on
a `View`.

A `ScrollView` needs a height to scroll in. In a column, `flex: 1` gives it what is left:

```css
.page { display: flex; flex-direction: column; height: 100%; }
.list { flex: 1; min-height: 0; }
```

## Media queries

`@media` works, so an app can change with the window's size or the person's choice of a dark look:

```css
@media (min-width: 600px) { … }
@media (prefers-color-scheme: dark) { … }
```

In code, `window.matchMedia('(min-width: 600px)')`, `window.innerWidth` and the `resize` event
[work too](../features/window-size.md).

## Blur what is behind

```css
.bar {
  position: absolute;
  background-color: rgba(255, 255, 255, 0.6);
  backdrop-filter: blur(16px);
}
```

Leave the color see-through, or there is nothing to see. In a native app this works on a `View` and on [HTML tags](./html.md), and only with a
class it has from the start: a class added later does not begin to blur, and one taken away does not stop. Of
`backdrop-filter`, only `blur()` works there. A web page in a `WebView` does not show through the blur. Add `-webkit-backdrop-filter` too, for older iPhones.

## Selectors

Classes, `:disabled`, `::placeholder`, `[aria-disabled="true"]` and `[aria-current="page"]` work. So do other attributes, tags and places such as `:first-child` on [HTML tags](./html.md).

## One style that changes often

`style` takes inline styles, for something like the width of a progress bar:

```auwla
<View class="bar" style="width: {percent}%;" />
```

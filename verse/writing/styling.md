# Styling

Write `<style>` blocks and `class`, as in any Auwla app. [Styling in the Auwla docs](../../docs-next/styling.md)
applies; this page has what is different in a native app.

## Sizes

A native view counts its padding and border inside its `width` and `height`. For the same size in a
browser, give the class `box-sizing: border-box`.

## Layout

Use flexbox. Things that must scroll go in a `ScrollView`: `overflow: auto` does not scroll in a native app.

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

## Selectors

Classes, `:disabled`, `::placeholder`, `[aria-disabled="true"]` and `[aria-current="page"]` work. Other attribute selectors do not.

## One style that changes often

`style` takes inline styles, for something like the width of a progress bar:

```auwla
<View class="bar" style="width: {percent}%;" />
```
